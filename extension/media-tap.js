// Media tap: runs in the page's own world, from the page's start (a registered
// content script with world MAIN, on the sites the learner gave Kelma access to).
//
// Players that stream (YouTube, most video sites) download the video ahead of
// where it plays and hand it to the browser piece by piece (Media Source
// Extensions: SourceBuffer.appendBuffer). The tap keeps a copy of those pieces
// as they pass, in memory on the learner's computer, around where the video is:
// - the sound (small: about a megabyte a minute, at most 12 MB);
// - the picture, at most 24 MB (48 MB while Kelma studies the page).
// "Use this scene" then takes a line's sound and picture from that copy, whether
// the line has played or not, without touching the video. Nothing leaves the
// page until the learner makes a card, and then only that line.
//
// It reads the two streaming containers (fragmented MP4 and WebM) just enough
// to cut them where a piece can be played from and to know each piece's time.
// Protected (DRM) streams are not kept. It must never disturb the page: every
// hook calls the browser's own function first and guards its own work.
;(() => {
  const root = typeof window !== 'undefined' ? window : globalThis
  if (root.__kelmaMediaTap) return
  // (An iPhone has only ManagedMediaSource / ManagedSourceBuffer, whose parent
  // prototypes hold the methods; elsewhere MediaSource / SourceBuffer, which a
  // ManagedMediaSource, where there is one, inherits from.)
  const owner = (start, name) => { let proto = start; while (proto && !Object.prototype.hasOwnProperty.call(proto, name)) proto = Object.getPrototypeOf(proto); return proto || null }
  const sourceClasses = [root.MediaSource, root.ManagedMediaSource].filter(item => typeof item === 'function')
  const bufferClass = root.SourceBuffer || root.ManagedSourceBuffer
  if (!sourceClasses.length || typeof bufferClass !== 'function') return
  const sourceProto = owner(sourceClasses[0].prototype, 'addSourceBuffer')
  const proto = owner(bufferClass.prototype, 'appendBuffer')
  if (!sourceProto || !proto) return
  const isMediaSource = object => sourceClasses.some(item => object instanceof item)
  // Not on the protected streaming services (their video can't be used anyway).
  try { if (/(^|\.)(netflix\.com|disneyplus\.com|primevideo\.com|amazon\.[a-z.]+)$/.test(root.location?.hostname || '')) return } catch {}

  // Bytes kept per stream: the sound, the picture, the picture while Kelma studies the page.
  // append: the largest piece of bytes copied from one appendBuffer.
  const limits = { audio: 12 * 1024 * 1024, video: 24 * 1024 * 1024, studying: 48 * 1024 * 1024, append: 64 * 1024 * 1024 }
  const ARMED_MS = 30 * 1000
  let armedUntil = 0 // Kelma studies the page (it says so every few seconds)

  // ---------------------------------------------------------------- bytes
  const EMPTY = new Uint8Array(0)
  const u32 = (b, p) => ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0
  const u64 = (b, p) => u32(b, p) * 4294967296 + u32(b, p + 4)
  const fourcc = (b, p) => String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3])
  function concat(parts) {
    let total = 0
    for (const part of parts) total += part.length
    const out = new Uint8Array(total)
    let at = 0
    for (const part of parts) { out.set(part, at); at += part.length }
    return out
  }
  function includes(bytes, text) {
    const codes = [...text].map(char => char.charCodeAt(0))
    outer: for (let i = 0; i + codes.length <= bytes.length; i++) {
      for (let k = 0; k < codes.length; k++) if (bytes[i + k] !== codes[k]) continue outer
      return true
    }
    return false
  }

  // ---------------------------------------------------------------- MP4 (ISO BMFF, fragmented)
  function* mp4Boxes(b, from = 0, to = b.length) {
    let pos = from
    while (pos + 8 <= to) {
      let size = u32(b, pos)
      const type = fourcc(b, pos + 4)
      let header = 8
      if (size === 1) {
        if (pos + 16 > to) return
        size = u64(b, pos + 8)
        header = 16
      } else if (size === 0) size = to - pos
      if (size < header || pos + size > to) return
      yield { type, body: pos + header, end: pos + size }
      pos += size
    }
  }
  const mp4Find = (b, type, from, to) => { for (const box of mp4Boxes(b, from, to)) if (box.type === type) return box; return null }
  const mp4All = (b, type, from, to) => [...mp4Boxes(b, from, to)].filter(box => box.type === type)

  // An init segment (ftyp + moov): each track's kind, timescale and default
  // sample duration and flags, what it carries, and whether it is protected.
  function mp4Init(b) {
    const info = { tracks: {}, audio: false, video: false, protected: includes(b, 'pssh') || includes(b, 'encv') || includes(b, 'enca') }
    const moov = mp4Find(b, 'moov', 0, b.length)
    if (!moov) return info
    for (const trak of mp4All(b, 'trak', moov.body, moov.end)) {
      const tkhd = mp4Find(b, 'tkhd', trak.body, trak.end)
      const mdia = mp4Find(b, 'mdia', trak.body, trak.end)
      const mdhd = mdia && mp4Find(b, 'mdhd', mdia.body, mdia.end)
      const hdlr = mdia && mp4Find(b, 'hdlr', mdia.body, mdia.end)
      if (!tkhd || !mdhd) continue
      const id = u32(b, tkhd.body + (b[tkhd.body] === 1 ? 20 : 12))
      const handler = hdlr ? fourcc(b, hdlr.body + 8) : ''
      info.tracks[id] = { video: handler === 'vide', timescale: u32(b, mdhd.body + (b[mdhd.body] === 1 ? 20 : 12)), duration: 0, flags: null }
      if (handler === 'soun') info.audio = true
      if (handler === 'vide') info.video = true
    }
    const mvex = mp4Find(b, 'mvex', moov.body, moov.end)
    if (mvex) {
      for (const trex of mp4All(b, 'trex', mvex.body, mvex.end)) {
        const track = info.tracks[u32(b, trex.body + 4)]
        if (track) { track.duration = u32(b, trex.body + 12); track.flags = u32(b, trex.body + 20) }
      }
    }
    return info
  }

  // A fragment (moof + mdat): when it starts and ends (seconds, in the file's own
  // time; of all its tracks) and whether it can be played from (its picture's
  // first sample is a keyframe).
  function mp4Fragment(b, init) {
    const moof = mp4Find(b, 'moof', 0, b.length)
    if (!moof) return null
    let start = Infinity
    let end = -Infinity
    let sync = true
    for (const traf of mp4All(b, 'traf', moof.body, moof.end)) {
      const tfhd = mp4Find(b, 'tfhd', traf.body, traf.end)
      const tfdt = mp4Find(b, 'tfdt', traf.body, traf.end)
      if (!tfhd || !tfdt) continue
      const flags = u32(b, tfhd.body) & 0xffffff
      const track = init.tracks[u32(b, tfhd.body + 4)] || Object.values(init.tracks)[0]
      if (!track || !track.timescale) continue
      let p = tfhd.body + 8
      if (flags & 0x1) p += 8
      if (flags & 0x2) p += 4
      let sampleDuration = track.duration
      if (flags & 0x8) { sampleDuration = u32(b, p); p += 4 }
      if (flags & 0x10) p += 4
      const defaultFlags = flags & 0x20 ? u32(b, p) : track.flags
      const base = b[tfdt.body] === 1 ? u64(b, tfdt.body + 4) : u32(b, tfdt.body + 4)
      let total = 0
      let first = null
      let runs = 0
      for (const trun of mp4All(b, 'trun', traf.body, traf.end)) {
        const runFlags = u32(b, trun.body) & 0xffffff
        const count = u32(b, trun.body + 4)
        let q = trun.body + 8
        if (runFlags & 0x1) q += 4
        let firstFlags = null
        if (runFlags & 0x4) { firstFlags = u32(b, q); q += 4 }
        const duration = runFlags & 0x100 ? 4 : 0
        const size = runFlags & 0x200 ? 4 : 0
        const perSample = duration + size + (runFlags & 0x400 ? 4 : 0) + (runFlags & 0x800 ? 4 : 0)
        if (!runs++) first = firstFlags ?? (runFlags & 0x400 ? u32(b, q + duration + size) : defaultFlags)
        if (duration) { for (let i = 0; i < count && q + i * perSample + 4 <= trun.end; i++) total += u32(b, q + i * perSample) } else total += count * sampleDuration
      }
      start = Math.min(start, base / track.timescale)
      end = Math.max(end, (base + total) / track.timescale)
      // (Bit 16 of a sample's flags: it is not a keyframe.)
      if (track.video && first !== null && ((first >>> 16) & 1)) sync = false
    }
    return end > start ? { start, end, sync } : null
  }

  // Follows the bytes a SourceBuffer is given, however they are split into
  // appends, and hands on each whole init segment and each whole fragment.
  function mp4Stream(emit) {
    let carry = EMPTY // a box header split between appends
    let remaining = 0 // bytes left of the box being read
    let type = ''
    let unit = null // { kind: 'init' | 'group', parts: [], moof }
    let lost = false
    const starts = ['ftyp', 'moov', 'styp', 'sidx', 'moof']
    const boxEnd = () => {
      if (type === 'moov' && unit?.kind === 'init') { emit('init', concat(unit.parts)); unit = null }
      else if (type === 'mdat' && unit?.kind === 'group') { emit('group', concat(unit.parts)); unit = null }
    }
    return {
      reset() { carry = EMPTY; remaining = 0; unit = null; lost = false },
      // Bytes went by unseen: wait for an append that starts a box.
      skip() { this.reset(); lost = true },
      push(bytes) {
        if (lost) {
          if (bytes.length < 8 || !starts.includes(fourcc(bytes, 4))) return
          this.reset()
        }
        let pos = 0
        while (pos < bytes.length) {
          if (remaining > 0) {
            const n = Math.min(remaining, bytes.length - pos)
            unit?.parts.push(bytes.subarray(pos, pos + n))
            remaining -= n
            pos += n
            if (remaining === 0) boxEnd()
            continue
          }
          const taken = Math.min(16 - carry.length, bytes.length - pos)
          const head = carry.length ? concat([carry, bytes.subarray(pos, pos + taken)]) : bytes.subarray(pos, pos + taken)
          if (head.length < 8) { carry = head.slice(); return }
          let size = u32(head, 0)
          let header = 8
          if (size === 1) {
            if (head.length < 16) { carry = head.slice(); return }
            size = u64(head, 8)
            header = 16
          }
          type = fourcc(head, 4)
          if (!/^[A-Za-z0-9 ]{4}$/.test(type) || size < header) { lost = true; unit = null; carry = EMPTY; remaining = 0; return }
          pos += header - carry.length
          carry = EMPTY
          if (type === 'ftyp') unit = { kind: 'init', parts: [] }
          else if (type === 'moov') { if (unit?.kind !== 'init') unit = { kind: 'init', parts: [] } }
          else if (type === 'moof') { if (!(unit?.kind === 'group' && !unit.moof)) unit = { kind: 'group', parts: [] }; unit.moof = true }
          else if (type === 'mdat') { if (!(unit?.kind === 'group' && unit.moof)) unit = null }
          else if (['styp', 'sidx', 'ssix', 'emsg', 'prft'].includes(type)) { if (!(unit?.kind === 'group' && !unit.moof)) unit = { kind: 'group', parts: [] } }
          unit?.parts.push(head.slice(0, header))
          remaining = size - header
          if (remaining === 0) boxEnd()
        }
      }
    }
  }

  // ---------------------------------------------------------------- WebM (Matroska)
  const EBML = 0x1a45dfa3
  const SEGMENT = 0x18538067
  const CLUSTER = 0x1f43b675
  const INFO = 0x1549a966
  const TRACKS = 0x1654ae6b
  const LEVEL1 = new Set([0x114d9b74, INFO, TRACKS, 0x1c53bb6b, 0x1254c367, 0x1043a770, 0x1941a469, 0xec, 0xbf])
  const vintLength = first => { let length = 1; for (let mask = 0x80; length <= 8 && !(first & mask); mask >>= 1) length++; return length }

  // An element's header at pos: { id, size (Infinity: unknown), length }, null
  // when its bytes aren't all there yet, { invalid } when it is not one.
  function ebmlHeader(b, pos, end) {
    if (pos >= end) return null
    const idLength = vintLength(b[pos])
    if (idLength > 4) return { invalid: true }
    if (pos + idLength >= end) return null
    let id = 0
    for (let i = 0; i < idLength; i++) id = id * 256 + b[pos + i]
    const first = b[pos + idLength]
    const sizeLength = vintLength(first)
    if (sizeLength > 8) return { invalid: true }
    if (pos + idLength + sizeLength > end) return null
    let size = first & (0xff >> sizeLength)
    let unknown = size === (0xff >> sizeLength)
    for (let i = 1; i < sizeLength; i++) {
      const value = b[pos + idLength + i]
      size = size * 256 + value
      if (value !== 0xff) unknown = false
    }
    return { id, size: unknown ? Infinity : size, length: idLength + sizeLength }
  }
  const ebmlUint = (b, pos, size) => { let value = 0; for (let i = 0; i < size; i++) value = value * 256 + b[pos + i]; return value }

  // An init segment (EBML header, Segment, Info, Tracks): nanoseconds per time
  // unit, and what it carries.
  function webmInit(b) {
    const info = { scale: 1000000, audio: false, video: false, protected: false }
    const head = ebmlHeader(b, 0, b.length)
    if (!head || head.invalid || head.size === Infinity) return info
    let pos = head.length + head.size
    const segment = ebmlHeader(b, pos, b.length)
    if (!segment || segment.id !== SEGMENT) return info
    pos += segment.length
    const walk = (from, to, visit) => {
      let q = from
      while (q < to) {
        const element = ebmlHeader(b, q, to)
        if (!element || element.invalid || element.size === Infinity) return
        visit(element, q + element.length)
        q += element.length + element.size
      }
    }
    walk(pos, b.length, (element, body) => {
      if (element.id === INFO) walk(body, body + element.size, (child, at) => { if (child.id === 0x2ad7b1) info.scale = ebmlUint(b, at, child.size) || info.scale })
      if (element.id === TRACKS) {
        walk(body, body + element.size, (entry, at) => {
          if (entry.id !== 0xae) return
          walk(at, at + entry.size, (field, value) => {
            if (field.id === 0x83) { const kind = ebmlUint(b, value, field.size); if (kind === 1) info.video = true; if (kind === 2) info.audio = true }
            if (field.id === 0x6d80) info.protected = true // ContentEncodings: encrypted or compressed
          })
        })
      }
    })
    return info
  }

  // A Cluster: when it starts and ends (seconds, the file's own time).
  function webmCluster(b, scale, frame) {
    const head = ebmlHeader(b, 0, b.length)
    if (!head || head.invalid) return null
    const end = b.length
    let timecode = null
    let last = 0
    let sync = null
    const block = (at, stop) => {
      const track = vintLength(b[at])
      if (at + track + 3 > stop) return
      const relative = (((b[at + track] << 8) | b[at + track + 1]) << 16) >> 16
      if (relative > last) last = relative
      if (sync === null) sync = Boolean(b[at + track + 2] & 0x80)
    }
    let pos = head.length
    while (pos < end) {
      const element = ebmlHeader(b, pos, end)
      if (!element || element.invalid || element.size === Infinity) break
      const body = pos + element.length
      if (element.id === 0xe7) timecode = ebmlUint(b, body, element.size)
      else if (element.id === 0xa3) block(body, body + element.size)
      else if (element.id === 0xa0) {
        sync ??= true // a keyframe is a block group without a reference: taken as one
        let q = body
        while (q < body + element.size) {
          const child = ebmlHeader(b, q, body + element.size)
          if (!child || child.invalid || child.size === Infinity) break
          if (child.id === 0xa1) block(q + child.length, q + child.length + child.size)
          q += child.length + child.size
        }
      }
      pos = body + element.size
    }
    if (timecode === null) return null
    const seconds = scale / 1e9
    return { start: timecode * seconds, end: (timecode + last) * seconds + frame, sync: sync !== false }
  }

  function webmStream(emit) {
    let carry = EMPTY
    let remaining = 0
    let current = 0
    let unit = null // { kind: 'init' | 'group', parts: [] }
    let keep = false
    let lost = false
    const elementEnd = () => {
      if (current === CLUSTER && unit?.kind === 'group') { emit('group', concat(unit.parts)); unit = null; keep = false }
    }
    return {
      // (An init segment still open stays: it is whole as far as it was given.)
      reset() { carry = EMPTY; remaining = 0; lost = false; keep = false; if (unit?.kind === 'group') unit = null },
      // Bytes went by unseen: wait for an append that starts an init or a cluster.
      skip() { this.reset(); lost = true },
      push(bytes) {
        if (lost) {
          const head = ebmlHeader(bytes, 0, bytes.length)
          if (!head || (head.id !== EBML && head.id !== CLUSTER)) return
          this.reset()
        }
        let pos = 0
        while (pos < bytes.length) {
          if (remaining > 0) {
            const n = Math.min(remaining, bytes.length - pos)
            if (keep) unit?.parts.push(bytes.subarray(pos, pos + n))
            remaining -= n
            pos += n
            if (remaining === 0) elementEnd()
            continue
          }
          const taken = Math.min(12 - carry.length, bytes.length - pos)
          const head = carry.length ? concat([carry, bytes.subarray(pos, pos + taken)]) : bytes.subarray(pos, pos + taken)
          const element = ebmlHeader(head, 0, head.length)
          if (element === null) { carry = head.slice(); return }
          const known = element.id === EBML || element.id === SEGMENT || element.id === CLUSTER || LEVEL1.has(element.id)
          if (element.invalid || !known || (element.size === Infinity && element.id !== SEGMENT)) { lost = true; carry = EMPTY; remaining = 0; if (unit?.kind === 'group') unit = null; return }
          pos += element.length - carry.length
          carry = EMPTY
          current = element.id
          const header = head.slice(0, element.length)
          if (element.id === EBML) { unit = { kind: 'init', parts: [header] }; keep = true; remaining = element.size }
          else if (element.id === SEGMENT) {
            // Its children follow. The file made of this init and some clusters
            // is not the size the original says: the size becomes "unknown".
            if (unit?.kind === 'init') {
              const idLength = vintLength(header[0])
              const sizeLength = header.length - idLength
              header[idLength] = 0xff >> (sizeLength - 1)
              header.fill(0xff, idLength + 1)
              unit.parts.push(header)
            }
          } else if (element.id === CLUSTER) {
            if (unit?.kind === 'init') emit('init', concat(unit.parts))
            unit = { kind: 'group', parts: [header] }
            keep = true
            remaining = element.size
            if (remaining === 0) elementEnd()
          } else {
            // Of the init: what describes the tracks (an index of the original
            // file would point nowhere).
            keep = unit?.kind === 'init' && (element.id === INFO || element.id === TRACKS)
            if (keep) unit.parts.push(header)
            remaining = element.size
          }
        }
      }
    }
  }

  // ---------------------------------------------------------------- what is kept
  const states = new Set() // one per SourceBuffer
  const byBuffer = new WeakMap()
  const urls = new Map() // blob: URL -> MediaSource
  let sequence = 0

  const formatOf = mime => (/webm/i.test(mime) ? 'webm' : /mp4|iso|m4s/i.test(mime) ? 'mp4' : '')
  function kindOf(mime, info) {
    const audio = /^audio\//i.test(mime) || /mp4a|opus|vorbis|ac-3|ec-3|flac/i.test(mime) || Boolean(info?.audio)
    const video = /avc|hvc|hev|vp0?[89]|av01|theora/i.test(mime) || Boolean(info?.video) || (/^video\//i.test(mime) && !/codecs/i.test(mime) && !info)
    return audio && video ? 'muxed' : video ? 'video' : 'audio'
  }

  let playheadAt = 0
  let playheadValue = null
  // Where the page's video is (media seconds), to keep what's near it.
  function playhead() {
    const now = Date.now()
    if (now - playheadAt < 1000) return playheadValue
    playheadAt = now
    playheadValue = null
    try {
      const elements = [...root.document.querySelectorAll('video, audio')]
      const element = elements.find(item => urls.has(item.currentSrc || item.src)) || elements.find(item => !item.paused) || elements[0]
      if (element && Number.isFinite(element.currentTime)) playheadValue = element.currentTime
    } catch {}
    return playheadValue
  }

  function prune(state) {
    const limit = state.kind !== 'video' ? limits.audio : Date.now() < armedUntil ? limits.studying : limits.video
    while (state.bytes > limit && state.groups.length > 1) {
      const at = playhead()
      let worst = 0
      if (at === null) { for (let i = 1; i < state.groups.length; i++) if (state.groups[i].seq < state.groups[worst].seq) worst = i }
      else {
        const distance = group => Math.max(group.start + group.offset - at, at - (group.end + group.offset), 0)
        for (let i = 1; i < state.groups.length; i++) if (distance(state.groups[i]) > distance(state.groups[worst])) worst = i
      }
      state.bytes -= state.groups[worst].data.length
      state.groups.splice(worst, 1)
    }
  }

  function createState(buffer, mime, source) {
    const state = { mime: String(mime || ''), format: formatOf(mime), kind: kindOf(String(mime || ''), null), source, init: null, groups: [], bytes: 0, parser: null, offset: 0, protected: false, lost: 0, unchecked: 0 }
    const emit = (what, data) => {
      if (what === 'init') {
        const info = state.format === 'mp4' ? mp4Init(data) : webmInit(data)
        // (key: the same init given again is the same stream.)
        let hash = 2166136261
        for (let i = 0; i < data.length; i++) hash = Math.imul(hash ^ data[i], 16777619) >>> 0
        state.init = { bytes: data, info, key: `${data.length}:${hash}` }
        state.protected = Boolean(info.protected)
        state.kind = kindOf(state.mime, info)
        if (state.protected) { state.groups = []; state.bytes = 0 }
        return
      }
      if (!state.init || state.protected) return
      const timing = state.format === 'mp4' ? mp4Fragment(data, state.init.info) : webmCluster(data, state.init.info.scale, state.kind === 'audio' ? 0.02 : 0.04)
      if (!timing || !(timing.end > timing.start)) { state.lost++; return }
      // placed: the browser put it where its own times say (null: not seen yet; see checkPlaced).
      const group = { data, start: timing.start, end: timing.end, sync: timing.sync, init: state.init, offset: state.offset, seq: ++sequence, placed: null }
      state.unchecked++
      // The same stretch given again (another quality): the newer one counts.
      for (let i = state.groups.length - 1; i >= 0; i--) {
        const old = state.groups[i]
        if (old.offset === group.offset && Math.abs(old.start - group.start) < 0.02) { state.bytes -= old.data.length; state.groups.splice(i, 1) }
      }
      state.groups.push(group)
      state.bytes += data.length
      prune(state)
    }
    state.makeParser = () => { state.parser = state.format === 'mp4' ? mp4Stream(emit) : state.format === 'webm' ? webmStream(emit) : null }
    state.makeParser()
    states.add(state)
    byBuffer.set(buffer, state)
    return state
  }

  function onAppend(buffer, data) {
    let state = byBuffer.get(buffer)
    if (!state) state = createState(buffer, '', null) // made before the tap was there
    // A protected stream is not copied at all.
    if (state.protected) return
    let view = null
    if (data instanceof ArrayBuffer) view = new Uint8Array(data)
    else if (ArrayBuffer.isView(data)) view = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    if (!view || !view.length) return
    // (A whole file given at once is not a stream to keep pieces of: left alone.
    // The parser finds its place again at the next piece that starts one.)
    if (view.length > limits.append) { state.parser?.skip(); return }
    const bytes = view.slice() // the page may reuse its buffer
    if (!state.format) {
      // No type known: an init segment says which container this is.
      if (bytes.length >= 8 && ['ftyp', 'moov'].includes(fourcc(bytes, 4))) state.format = 'mp4'
      else if (bytes.length >= 4 && u32(bytes, 0) === EBML) state.format = 'webm'
      else return
      state.makeParser()
    }
    // In "sequence" mode the browser gives the pieces its own times: not kept.
    if (buffer.mode === 'sequence') { state.groups = []; state.bytes = 0; state.parser?.reset(); return }
    state.offset = Number(buffer.timestampOffset) || 0
    state.parser?.push(bytes)
  }

  // Is each new piece in the SourceBuffer where its own times (plus the offset)
  // say? Looked at whenever the SourceBuffer finishes something. A piece is only
  // handed out once it was seen there: its times can then be trusted. One that
  // isn't there while the buffer is at rest never will be (other times than its
  // own, or the browser dropped it); while the buffer is busy (players give the
  // next piece at once), it may be the one being taken in: looked at again.
  function checkPlaced(buffer) {
    const state = byBuffer.get(buffer)
    if (!state || !state.unchecked) return
    let ranges = null
    try { ranges = buffer.buffered } catch { return }
    if (!ranges || typeof ranges.length !== 'number') return
    const atRest = buffer.updating === false
    let left = 0
    for (const group of state.groups) {
      if (group.placed !== null) continue
      const middle = (group.start + group.end) / 2 + group.offset
      let inside = false
      for (let i = 0; i < ranges.length; i++) if (middle >= ranges.start(i) - 0.05 && middle <= ranges.end(i) + 0.05) { inside = true; break }
      if (inside) group.placed = true
      else if (atRest) group.placed = false
      else left++
    }
    state.unchecked = left
  }
  const watched = new WeakSet() // SourceBuffers whose 'updateend' the tap listens to

  // ---------------------------------------------------------------- hooks
  const addSourceBuffer = sourceProto.addSourceBuffer
  sourceProto.addSourceBuffer = function (mime) {
    const buffer = addSourceBuffer.apply(this, arguments)
    try {
      createState(buffer, mime, this)
      this.addEventListener('sourceclose', () => { for (const state of [...states]) if (state.source === this) states.delete(state) })
    } catch {}
    return buffer
  }
  const appendBuffer = proto.appendBuffer
  proto.appendBuffer = function (data) {
    const result = appendBuffer.apply(this, arguments) // (when it throws, nothing was given)
    try {
      onAppend(this, data)
      if (!watched.has(this)) {
        watched.add(this)
        this.addEventListener('updateend', () => { try { checkPlaced(this) } catch {} })
      }
    } catch {}
    return result
  }
  const abort = proto.abort
  proto.abort = function () {
    try { byBuffer.get(this)?.parser?.reset() } catch {}
    return abort.apply(this, arguments)
  }
  if (typeof proto.changeType === 'function') {
    const changeType = proto.changeType
    proto.changeType = function (mime) {
      const result = changeType.apply(this, arguments)
      try {
        const state = byBuffer.get(this)
        if (state) { state.mime = String(mime || ''); const format = formatOf(state.mime); if (format && format !== state.format) { state.format = format; state.makeParser() } else state.parser?.reset() }
      } catch {}
      return result
    }
  }
  try {
    const createObjectURL = root.URL.createObjectURL
    root.URL.createObjectURL = function (object) {
      const url = createObjectURL.apply(this, arguments)
      try { if (isMediaSource(object)) { urls.set(url, object); if (urls.size > 20) urls.delete(urls.keys().next().value) } } catch {}
      return url
    }
  } catch {}

  // ---------------------------------------------------------------- taking a line
  function base64(bytes) {
    let binary = ''
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
    return root.btoa(binary)
  }

  // The kept pieces that hold from..to (media seconds), in order and without a
  // hole, as playable files ("parts": an init segment and the pieces after it).
  // A part begins with a piece that can be played from (a keyframe): when the
  // line begins inside a group of pictures, the part begins before the line.
  // Nearly always one part. More when the player changed quality inside the
  // line: a part per quality; the next part's start is where the one before it
  // stops counting. pad: seconds around the line worth another piece (the
  // sound's are small).
  function select(state, from, to, pad) {
    const gap = 0.25
    const all = state.groups
      .filter(group => group.placed === true)
      .map(group => ({ group, a: group.start + group.offset, b: group.end + group.offset, family: `${group.init.key}@${group.offset}` }))
      .sort((x, y) => x.a - y.a)
    const items = all.filter(item => item.b > from - pad + 0.02 && item.a < to + pad - 0.02)
    if (!items.length) return null
    // The pieces from the last one that can be played from, up to this one (the
    // same stream, no hole), or null.
    const lead = item => {
      const run = [item]
      while (!run[0].group.sync) {
        const first = run[0]
        const previous = run.length < 64 ? all.find(other => other.family === first.family && Math.abs(other.b - first.a) <= gap && other.a < first.a - 0.02) : null
        if (!previous) return null
        run.unshift(previous)
      }
      return run
    }
    const chain = []
    let cursor = from - pad
    while (cursor < to + pad - 0.02 && chain.length < 256) {
      const last = chain[chain.length - 1]
      // The piece that goes on where the last one ended, in the same stream ...
      let next = last ? items.find(item => item.family === last.family && Math.abs(item.a - last.b) <= gap && item.b > last.b + 0.02) : null
      let run = next ? [next] : null
      // ... else one (the line's first, or of another quality) that holds this
      // moment: the newest, which is what the browser plays ...
      if (!run) {
        const holding = items.filter(item => item.a <= cursor + gap && item.b > cursor + 0.02 && !chain.includes(item)).sort((x, y) => y.group.seq - x.group.seq)
        for (const item of holding) { run = lead(item); if (run) { next = item; break } }
      }
      // ... else, when the line's start isn't there, the first piece after it
      // that can be played from.
      if (!run && !chain.length) { next = items.find(item => item.group.sync && item.a > cursor) || null; run = next ? [next] : null }
      if (!run) break
      for (const item of run) if (!chain.includes(item)) chain.push(item)
      cursor = next.b
    }
    if (!chain.length) return null
    const parts = []
    for (const item of chain) {
      const part = parts[parts.length - 1]
      if (part && part.family === item.family && Math.abs(item.a - part.to) <= gap) { part.datas.push(item.group.data); part.to = item.b } else parts.push({ family: item.family, init: item.group.init, offset: item.group.offset, datas: [item.group.data], from: item.a, to: item.b })
    }
    if (parts.length > 4) return null
    const files = parts.map(part => ({ bytes: concat([part.init.bytes, ...part.datas]), from: part.from, to: part.to, offset: part.offset }))
    return { parts: files, from: files[0].from, to: files[files.length - 1].to, bytes: files.reduce((sum, file) => sum + file.bytes.length, 0), mime: state.mime }
  }

  const describe = () => [...states].map(state => {
    const groups = [...state.groups].sort((x, y) => x.start - y.start)
    const span = groups.length ? `${(groups[0].start + groups[0].offset).toFixed(1)}–${(groups[groups.length - 1].end + groups[groups.length - 1].offset).toFixed(1)} s` : 'nothing'
    return `${state.kind} ${state.format || '?'}${state.init ? '' : ' (no init)'}${state.protected ? ' (protected)' : ''}: ${span}, ${groups.length} piece${groups.length === 1 ? '' : 's'}`
  }).join('; ') || 'no streams'

  // request: { src (the element's blob: address), from, to (media seconds),
  //            video (also the picture), maxVideoBytes }
  // Answers { audio: { parts: [{ data (base64 of a playable file), offset, from,
  //           to }], mime, from, to, bytes, hasVideo }, video: the same or null,
  //           state, streams }, or { state, streams } when it has nothing of the
  //           line. streams: the element plays a stream (not a file).
  // Times are media seconds: a file's own time + its offset is media time. (A
  // picture's from / to are its pieces' decode times: its first frame can show a
  // few frames later; the file itself says when.)
  function take(request = {}) {
    const from = Number(request.from)
    const to = Number(request.to)
    const state = describe()
    const source = urls.get(String(request.src || '')) || null
    const mine = [...states].filter(item => !source || item.source === source || !item.source)
    const streams = Boolean(source) || mine.some(item => item.groups.length > 0)
    if (!(to > from)) return { state, streams }
    const held = found => Math.min(found.to, to) - Math.max(found.from, from)
    const pick = kinds => {
      let best = null
      for (const item of mine) {
        if (!kinds.includes(item.kind)) continue
        const found = select(item, from, to, item.kind === 'video' ? 0 : 0.35)
        if (found && held(found) > 0 && (!best || held(found) > held(best))) best = { ...found, kind: item.kind }
      }
      return best
    }
    const pack = found => ({
      parts: found.parts.map(part => ({ data: base64(part.bytes), offset: part.offset, from: part.from, to: part.to })),
      mime: found.mime, from: found.from, to: found.to, bytes: found.bytes, hasVideo: found.kind === 'muxed'
    })
    const audio = pick(['audio', 'muxed'])
    if (!audio) return { state, streams }
    const result = { audio: pack(audio), video: null, state, streams }
    if (request.video !== false && audio.kind !== 'muxed') {
      const video = pick(['video'])
      const limit = Number(request.maxVideoBytes) || 6 * 1024 * 1024
      if (video && video.bytes <= limit) result.video = pack(video)
      else if (video) result.videoTooLarge = video.bytes
    }
    return result
  }

  const api = {
    take,
    describe,
    arm() { armedUntil = Date.now() + ARMED_MS },
    // (For tests and for looking into a page.)
    limits,
    pieces: () => [...states].map(state => ({
      kind: state.kind, mime: state.mime, bytes: state.bytes, lost: state.lost,
      pieces: [...state.groups].sort((x, y) => x.start - y.start).map(group => ({
        from: +(group.start + group.offset).toFixed(3), to: +(group.end + group.offset).toFixed(3), bytes: group.data.length,
        sync: group.sync, placed: group.placed, init: group.init.key, seq: group.seq
      }))
    }))
  }
  try { Object.defineProperty(root, '__kelmaMediaTap', { value: api }) } catch { root.__kelmaMediaTap = api }

  // The helper's scripts live in another world of this page: they ask with an
  // event and are answered with one, at once (plain text crosses between worlds).
  root.addEventListener?.('kelma-tap-ask', event => {
    try {
      const message = JSON.parse(String(event.detail || 'null'))
      if (!message || typeof message.id !== 'string') return
      let result = true
      if (message.type === 'arm') api.arm()
      else if (message.type === 'take') {
        try { result = take(message) } catch (error) { result = { state: `tap error: ${String(error?.message || error).slice(0, 120)}` } }
      }
      root.dispatchEvent(new root.CustomEvent('kelma-tap-answer', { detail: JSON.stringify({ id: message.id, result }) }))
    } catch {}
  })
})()
