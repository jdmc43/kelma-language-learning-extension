// The subtitle tracks inside a Matroska / WebM file (MKV: anime fansubs, rips):
// text tracks (SRT, ASS/SSA, WebVTT), read straight from the file in pieces —
// the video itself is skipped over, never decoded.

const ID = {
  EBML: 0x1a45dfa3, Segment: 0x18538067, Info: 0x1549a966, TimecodeScale: 0x2ad7b1,
  Tracks: 0x1654ae6b, TrackEntry: 0xae, TrackNumber: 0xd7, TrackType: 0x83, CodecID: 0x86,
  Language: 0x22b59c, LanguageIETF: 0x22b59d, Name: 0x536e, FlagForced: 0x55aa, FlagDefault: 0x88,
  Cluster: 0x1f43b675, Timecode: 0xe7, SimpleBlock: 0xa3, BlockGroup: 0xa0, Block: 0xa1, BlockDuration: 0x9b
}
const MASTER = new Set([ID.Segment, ID.Info, ID.Tracks, ID.TrackEntry, ID.Cluster, ID.BlockGroup])
const TEXT_CODECS = /^S_TEXT\/(UTF8|ASCII|ASS|SSA|WEBVTT)$|^S_(ASS|SSA)$/

// Matroska's ISO 639-2 codes (ger, jpn…) as the short ones the panel uses (de, ja…).
const SHORT = {
  ger: 'de', deu: 'de', eng: 'en', fre: 'fr', fra: 'fr', spa: 'es', ita: 'it', jpn: 'ja', chi: 'zh', zho: 'zh', kor: 'ko',
  rus: 'ru', por: 'pt', ara: 'ar', dut: 'nl', nld: 'nl', pol: 'pl', tur: 'tr', swe: 'sv', nor: 'no', nob: 'no', dan: 'da',
  fin: 'fi', gre: 'el', ell: 'el', heb: 'he', hin: 'hi', tha: 'th', vie: 'vi', ind: 'id', ukr: 'uk', cze: 'cs', ces: 'cs',
  hun: 'hu', rum: 'ro', ron: 'ro', per: 'fa', fas: 'fa', cat: 'ca', bul: 'bg', hrv: 'hr', srp: 'sr', slo: 'sk', slk: 'sk', may: 'ms', msa: 'ms', fil: 'tl', tgl: 'tl'
}
export function languageTag(value) {
  const code = String(value || '').trim()
  if (!code || code === 'und') return ''
  return SHORT[code.toLowerCase()] || code
}

/** A variable-length integer at `at`: { value, length } (value -1: unknown size). */
export function readVint(bytes, at, { marker = false } = {}) {
  const first = bytes[at]
  if (first === undefined) return null
  let length = 1
  while (length <= 8 && !(first & (0x80 >> (length - 1)))) length++
  if (length > 8 || at + length > bytes.length) return null
  let value = marker ? first : first & (0xff >> length)
  let allOnes = value === (0xff >> length)
  for (let i = 1; i < length; i++) {
    value = value * 256 + bytes[at + i]
    if (bytes[at + i] !== 0xff) allOnes = false
  }
  return { value: !marker && allOnes ? -1 : value, length }
}

const uint = (bytes, at, size) => { let value = 0; for (let i = 0; i < size; i++) value = value * 256 + bytes[at + i]; return value }
const text = (bytes, at, size) => new TextDecoder().decode(bytes.subarray(at, at + size)).replace(/\0+$/, '')

/** An ASS event as Matroska stores it ("ReadOrder,Layer,Style,Name,MarginL,MarginR,MarginV,Effect,Text") → the text. */
export function assBlockText(payload) {
  const parts = payload.split(',')
  const body = parts.length >= 9 ? parts.slice(8).join(',') : payload
  return body.replace(/\{[^}]*\}/g, '').replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' ').split('\n').map(line => line.trim()).filter(Boolean).join('\n')
}

// Reads a Blob (a File) in windows, as a byte stream with skipping.
function reader(blob, windowSize = 4 * 1024 * 1024) {
  let start = 0
  let bytes = new Uint8Array(0)
  return {
    get size() { return blob.size },
    /** The bytes at [at, at + length), loading the window that holds them. */
    async at(at, length) {
      if (at >= start && at + length <= start + bytes.length) return { bytes, offset: at - start }
      start = at
      bytes = new Uint8Array(await blob.slice(at, Math.min(blob.size, at + Math.max(length, windowSize))).arrayBuffer())
      return { bytes, offset: 0 }
    }
  }
}

/**
 * The file's text subtitle tracks: [{ number, codec, lang, label, forced, default, cues: [{ start, end, text }] }].
 * onProgress(fraction) while it reads; signal stops it.
 */
export async function mkvSubtitleTracks(blob, { onProgress = () => {}, signal } = {}) {
  const file = reader(blob)
  let scale = 1_000_000 // ns per timecode unit
  const tracks = new Map()
  let clusterTime = 0
  let lastReport = 0

  async function header(at) {
    const { bytes, offset } = await file.at(at, 16)
    const id = readVint(bytes, offset, { marker: true })
    if (!id) return null
    const size = readVint(bytes, offset + id.length)
    if (!size) return null
    return { id: id.value, size: size.value, data: at + id.length + size.length }
  }
  async function body(element, limit = 1 << 20) {
    const length = Math.min(element.size, limit)
    const { bytes, offset } = await file.at(element.data, length)
    return { bytes, offset, length }
  }
  function track(entry) { return tracks.get(entry) }

  async function block(element, duration = 0) {
    // Only the start, to see the track; a subtitle block is read whole.
    const { bytes, offset } = await file.at(element.data, 8)
    const number = readVint(bytes, offset)
    if (!number) return
    const sub = track(number.value)
    if (!sub) return
    const full = await body(element, 256 * 1024)
    const at = full.offset + number.length
    const relative = (full.bytes[at] << 8 | full.bytes[at + 1]) << 16 >> 16
    const flags = full.bytes[at + 2]
    if (flags & 0x06) return // laced: not used by subtitles
    const payload = text(full.bytes, at + 3, full.length - number.length - 3)
    const start = ((clusterTime + relative) * scale) / 1e9
    const end = duration ? ((clusterTime + relative + duration) * scale) / 1e9 : start + 3
    const value = /ASS|SSA/.test(sub.codec) ? assBlockText(payload) : payload.replace(/<[^>]+>/g, '').trim()
    if (value) sub.cues.push({ start, end, text: value })
  }

  async function walk(from, to, parent) {
    let at = from
    while (at < to && at < file.size) {
      if (signal?.aborted) throw new DOMException('Stopped', 'AbortError')
      const element = await header(at)
      if (!element) return
      const end = element.size < 0 ? to : element.data + element.size
      if (element.id === ID.Cluster) {
        clusterTime = 0
        if (at - lastReport > 32 * 1024 * 1024) { lastReport = at; onProgress(at / file.size) }
      }
      if (MASTER.has(element.id)) {
        if (element.id === ID.TrackEntry) {
          const entry = { number: 0, type: 0, codec: '', lang: '', label: '', forced: false, default: false }
          await entryFields(element, entry)
          if (entry.type === 17 && TEXT_CODECS.test(entry.codec)) tracks.set(entry.number, { ...entry, cues: [] })
        } else if (element.id === ID.BlockGroup) {
          let blockElement = null
          let duration = 0
          let inner = element.data
          while (inner < end) {
            const child = await header(inner)
            if (!child) break
            if (child.id === ID.Block) blockElement = child
            if (child.id === ID.BlockDuration) { const { bytes, offset } = await file.at(child.data, child.size); duration = uint(bytes, offset, child.size) }
            inner = child.data + child.size
          }
          if (blockElement) await block(blockElement, duration)
        } else {
          // Subtitles must come before the clusters' blocks: a file without text tracks stops after Tracks.
          if (element.id === ID.Cluster && !tracks.size) return 'none'
          if (await walk(element.data, end, element.id) === 'none') return 'none'
        }
      } else if (element.id === ID.TimecodeScale && parent === ID.Info) {
        const { bytes, offset } = await file.at(element.data, element.size)
        scale = uint(bytes, offset, element.size) || scale
      } else if (element.id === ID.Timecode && parent === ID.Cluster) {
        const { bytes, offset } = await file.at(element.data, element.size)
        clusterTime = uint(bytes, offset, element.size)
      } else if (element.id === ID.SimpleBlock && parent === ID.Cluster) {
        await block(element)
      }
      if (element.size < 0) return
      at = end
    }
  }

  async function entryFields(element, entry) {
    const { bytes, offset, length } = await body(element)
    let at = offset
    while (at < offset + length) {
      const id = readVint(bytes, at, { marker: true })
      const size = id && readVint(bytes, at + id.length)
      if (!id || !size || size.value < 0) break
      const data = at + id.length + size.length
      if (id.value === ID.TrackNumber) entry.number = uint(bytes, data, size.value)
      else if (id.value === ID.TrackType) entry.type = uint(bytes, data, size.value)
      else if (id.value === ID.CodecID) entry.codec = text(bytes, data, size.value)
      else if (id.value === ID.Language && !entry.lang) entry.lang = text(bytes, data, size.value)
      else if (id.value === ID.LanguageIETF) entry.lang = text(bytes, data, size.value)
      else if (id.value === ID.Name) entry.label = text(bytes, data, size.value)
      else if (id.value === ID.FlagForced) entry.forced = uint(bytes, data, size.value) === 1
      else if (id.value === ID.FlagDefault) entry.default = uint(bytes, data, size.value) === 1
      at = data + size.value
    }
  }

  const first = await header(0)
  if (!first || first.id !== ID.EBML) return []
  await walk(first.data + first.size, file.size, 0)
  onProgress(1)
  return [...tracks.values()].map(track => ({
    ...track,
    lang: languageTag(track.lang),
    cues: track.cues.sort((a, b) => a.start - b.start)
  })).filter(track => track.cues.length)
}
