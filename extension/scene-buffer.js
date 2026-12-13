// "Use this scene", in the background: when the learner makes a card,
// takeLine() hands back the line's sound and picture and a picture of this
// moment, at once, without touching the video and without asking anything:
// 1. from what the page's player has downloaded (media-tap.js, in the page's own
//    world, on sites that stream): the whole line, whether it has played or not;
// 2. else from what has played. While a video plays (Study follows its page),
//    this file keeps the last couple of minutes of it, in memory, on the
//    learner's computer:
//    - the sound, as raw samples (the page's own audio, captured from the element);
//    - the picture, encoded on the fly (WebCodecs VP8, at most 480 px, 15 fps, a
//      keyframe every second, so any stretch can be cut out exactly).
//    take() gives the line from it: whole when it played through, else the part
//    that played (playback began inside it, or it is still playing);
// 3. a file (nothing streams: Immersion's own player, a video file on a page)
//    whose line has not played through: a second, silent copy of the file,
//    never shown and never heard, plays the line once and is kept the same way.
//    That takes as long as the line.
// The learner's video is never replayed, moved or played.
//
// Protected (DRM) and cross-origin video can't be read; the card is then made
// without a recording (the answer says why).
/* exported KelmaSceneBuffer */
// eslint-disable-next-line no-var
// (create: one buffer follows one video: the learner's, and for a moment the
// silent copy a file's line is taken from.)
var KelmaSceneBuffer = globalThis.KelmaSceneBuffer || (function create() {
  const KEEP_MS = 150 * 1000 // wall-clock time kept
  const AGAIN_MAX_SECONDS = 45 // the longest line a silent copy plays
  const FPS = 15
  const MAX_WIDTH = 480
  const KEYFRAME_EVERY = 1 // seconds of media time

  let video = null
  let stopped = true
  // Runs: increase at every seek / new source, so a stretch never spans one. The
  // sound and the picture each keep their own (each notices its own gaps).
  let soundRun = 0
  let frameRun = 0

  // Sound
  let stream = null
  let context = null
  let processor = null
  let source = null
  let sampleRate = 48000
  let blocks = [] // { run, start, end (media s), rate, samples: Int16Array, at }
  let resume = null
  let armTimer = 0
  let lastSoundEnd = null // media s where the last sound block ended
  let watchTracks = 0
  let soundError = ''

  // Picture
  let encoder = null
  let canvas = null
  let draw = null
  let size = null // { width, height }
  let frames = [] // { run, ts (media µs), key, data: Uint8Array, at }
  let pending = new Map() // timestamp µs -> run, for frames being encoded
  let lastFrame = -1 // media s of the last frame drawn
  let lastKey = -Infinity
  let frameHandle = 0
  let pictureOff = false // the frames can't be read (tainted) or no WebCodecs

  const now = () => Date.now()
  function prune() {
    const cutoff = now() - KEEP_MS
    while (blocks.length && blocks[0].at < cutoff) blocks.shift()
    // Keep frames from a keyframe on.
    while (frames.length && frames[0].at < cutoff) frames.shift()
    while (frames.length && !frames[0].key) frames.shift()
  }

  function startSound() {
    const firefox = typeof video.captureStream !== 'function' && typeof video.mozCaptureStream === 'function'
    // Firefox's mozCaptureStream takes the sound away from the speakers: never on the
    // learner's video — only on the silent copy a file's line is taken from, which
    // no one should hear anyway. captureStream leaves the sound playing.
    if ((firefox && !silentCopy) || (!firefox && typeof video.captureStream !== 'function')) return
    // Refused for a video from another site (no CORS); tried again when the
    // element loads something else (retrySound).
    try { stream = firefox ? video.mozCaptureStream() : video.captureStream() } catch { stream = null; return }
    context = new AudioContext()
    sampleRate = context.sampleRate
    processor = context.createScriptProcessor(4096, 2, 1)
    const mute = context.createGain()
    mute.gain.value = 0
    processor.connect(mute)
    mute.connect(context.destination)
    // Each block's media time follows from the samples before it (callbacks come
    // late when the page is busy, YouTube's often is); the element's clock only
    // re-anchors after a pause or when they drift apart by a second.
    let playing = false
    processor.onaudioprocess = event => {
      if (stopped || !video || video.paused || video.seeking || video.ended) { playing = false; return }
      const input = event.inputBuffer
      const count = input.length
      const left = input.getChannelData(0)
      const right = input.numberOfChannels > 1 ? input.getChannelData(1) : left
      const samples = new Int16Array(count)
      for (let i = 0; i < count; i++) {
        const value = Math.max(-1, Math.min(1, (left[i] + right[i]) / 2))
        samples[i] = value < 0 ? value * 0x8000 : value * 0x7fff
      }
      const rate = video.playbackRate || 1
      const seconds = (count / sampleRate) * rate
      const clock = video.currentTime
      let start
      if (playing && lastSoundEnd !== null && Math.abs(lastSoundEnd + seconds - clock) < 1) start = lastSoundEnd
      else {
        start = Math.max(0, clock - seconds)
        if (lastSoundEnd === null || Math.abs(start - lastSoundEnd) > 1) soundRun++
      }
      playing = true
      lastSoundEnd = start + seconds
      blocks.push({ run: soundRun, start, end: lastSoundEnd, rate, samples, at: now() })
      prune()
    }
    // A new source in the same element (the next video) brings new tracks:
    // listen to the current ones.
    // The element only gets its audio track once it plays, and browsers don't
    // all announce it: look when it plays, and every second.
    let connectedTrack = null
    const connect = () => {
      if (!context) return
      const track = stream.getAudioTracks().find(item => item.readyState === 'live')
      if (!track || track === connectedTrack) return
      try { source?.disconnect() } catch {}
      source = context.createMediaStreamSource(new MediaStream([track]))
      source.connect(processor)
      connectedTrack = track
    }
    connect()
    stream.addEventListener?.('addtrack', connect)
    watchTracks = setInterval(connect, 1000)
    video.addEventListener('playing', connect)
    // Browsers start audio processing suspended until the page was used; playing
    // usually follows a click, so resume then.
    resume = () => { if (context?.state === 'suspended') void context.resume().catch(() => {}) }
    video.addEventListener('play', resume)
    resume()
  }

  function configure(width, height) {
    const w = Math.min(MAX_WIDTH, width) & ~1
    const h = Math.max(2, Math.round((w * height) / width) & ~1)
    if (size && size.width === w && size.height === h) return true
    try {
      encoder?.close()
      encoder = new VideoEncoder({
        output: (chunk) => {
          const data = new Uint8Array(chunk.byteLength)
          chunk.copyTo(data)
          const chunkRun = pending.get(chunk.timestamp) ?? frameRun
          pending.delete(chunk.timestamp)
          frames.push({ run: chunkRun, ts: chunk.timestamp, key: chunk.type === 'key', data, at: now() })
        },
        error: () => { pictureOff = true }
      })
      encoder.configure({ codec: 'vp8', width: w, height: h, bitrate: 450000, framerate: FPS, latencyMode: 'realtime' })
      canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      draw = canvas.getContext('2d')
      size = { width: w, height: h }
      lastKey = -Infinity
      return true
    } catch {
      pictureOff = true
      return false
    }
  }

  function onFrame(_now, metadata) {
    if (stopped || !video) return
    frameHandle = video.requestVideoFrameCallback(onFrame)
    if (pictureOff || video.paused) return
    const time = Number(metadata?.mediaTime ?? video.currentTime)
    // Dropped frames (a busy page) are fine; a step back or a big jump is a new run.
    if (lastFrame >= 0 && (time < lastFrame - 0.05 || time - lastFrame > 2)) { frameRun++; lastKey = -Infinity }
    if (lastFrame >= 0 && time - lastFrame < 1 / FPS - 0.005 && time >= lastFrame) return
    if (!video.videoWidth || !configure(video.videoWidth, video.videoHeight)) return
    if (encoder.encodeQueueSize > 4) return // the computer is busy: skip a frame
    try {
      draw.drawImage(video, 0, 0, size.width, size.height)
      const timestamp = Math.round(time * 1e6)
      const frame = new VideoFrame(canvas, { timestamp })
      const key = time - lastKey >= KEYFRAME_EVERY || time < lastKey
      if (key) lastKey = time
      pending.set(timestamp, frameRun)
      encoder.encode(frame, { keyFrame: key })
      frame.close()
      lastFrame = time
    } catch {
      // A video from another site: the page may not read its frames.
      pictureOff = true
    }
  }

  // Another source in the same element: a new run; its frames may be readable
  // (or not) and sized differently.
  function retrySound() {
    if (stream || stopped || !video) return
    try { startSound() } catch (error) { soundError = String(error?.message || error) }
  }

  // The learner (or the site) seeks: what follows is a new stretch.
  function onSeeking() {
    soundRun++
    frameRun++
    lastSoundEnd = null
    lastFrame = -1
    lastKey = -Infinity
  }

  function onNewSource() {
    soundRun++
    frameRun++
    lastSoundEnd = null
    pictureOff = typeof VideoEncoder !== 'function'
    size = null
    lastFrame = -1
    lastKey = -Infinity
  }

  function startPicture() {
    if (typeof VideoEncoder !== 'function' || typeof VideoFrame !== 'function' || typeof video.requestVideoFrameCallback !== 'function') {
      pictureOff = true
      return
    }
    frameHandle = video.requestVideoFrameCallback(onFrame)
  }

  function stop() {
    stopped = true
    clearInterval(armTimer)
    if (resume) { try { video?.removeEventListener('play', resume) } catch {} resume = null }
    clearInterval(watchTracks)
    try { video?.cancelVideoFrameCallback?.(frameHandle) } catch {}
    try { video?.removeEventListener('emptied', onNewSource); video?.removeEventListener('seeking', onSeeking); video?.removeEventListener('loadeddata', retrySound); video?.removeEventListener('playing', retrySound) } catch {}
    lastSoundEnd = null
    try { source?.disconnect(); processor?.disconnect() } catch {}
    void context?.close?.().catch?.(() => {})
    for (const track of stream?.getTracks?.() || []) { try { track.stop() } catch {} }
    try { encoder?.close() } catch {}
    stream = context = processor = source = encoder = canvas = draw = size = null
    blocks = []
    frames = []
    pending = new Map()
    lastFrame = -1
    lastKey = -Infinity
    video = null
  }

  // Follow this video (another one: start over). Safe to call repeatedly.
  // tap: false for the silent copy (nothing to tell the page's tap).
  let silentCopy = false // following the silent copy of a file (recordAgain), not the learner's video
  function start(element, { tap = true, copy = false } = {}) {
    if (!element || element === video) return
    stop()
    video = element
    silentCopy = copy
    stopped = false
    pictureOff = false
    soundRun++
    frameRun++
    // Kelma studies this page: the tap may keep more of the picture.
    if (tap) {
      askTap('arm')
      armTimer = setInterval(() => askTap('arm'), 10000)
    }
    try { startSound() } catch (error) { soundError = String(error?.message || error) }
    try { startPicture() } catch { pictureOff = true }
    element.addEventListener('emptied', onNewSource)
    element.addEventListener('seeking', onSeeking)
    element.addEventListener('loadeddata', retrySound)
    element.addEventListener('playing', retrySound)
  }

  // The picture of this moment (JPEG data URL), or ''.
  function picture() {
    if (!video?.videoWidth) return ''
    try {
      const scale = Math.min(1, 960 / video.videoWidth)
      const still = document.createElement('canvas')
      still.width = Math.round(video.videoWidth * scale)
      still.height = Math.round(video.videoHeight * scale)
      still.getContext('2d').drawImage(video, 0, 0, still.width, still.height)
      return still.toDataURL('image/jpeg', 0.82)
    } catch {
      return ''
    }
  }

  function wav(samples, rate) {
    const bytes = new Uint8Array(44 + samples.length * 2)
    const view = new DataView(bytes.buffer)
    const text = (at, value) => { for (let i = 0; i < value.length; i++) bytes[at + i] = value.charCodeAt(i) }
    text(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVE')
    text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
    text(36, 'data'); view.setUint32(40, samples.length * 2, true)
    for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, samples[i], true)
    return bytes
  }

  // VP8 frames in an IVF file (timestamps in ms from the first frame).
  function ivf(picked, width, height) {
    const total = 32 + picked.reduce((sum, frame) => sum + 12 + frame.data.length, 0)
    const bytes = new Uint8Array(total)
    const view = new DataView(bytes.buffer)
    bytes.set([0x44, 0x4b, 0x49, 0x46], 0) // DKIF
    view.setUint16(4, 0, true); view.setUint16(6, 32, true)
    bytes.set([0x56, 0x50, 0x38, 0x30], 8) // VP80
    view.setUint16(12, width, true); view.setUint16(14, height, true)
    view.setUint32(16, 1000, true); view.setUint32(20, 1, true)
    view.setUint32(24, picked.length, true)
    let at = 32
    const first = picked[0].ts
    for (const frame of picked) {
      view.setUint32(at, frame.data.length, true)
      const ms = Math.round((frame.ts - first) / 1000)
      view.setUint32(at + 4, ms, true); view.setUint32(at + 8, 0, true)
      bytes.set(frame.data, at + 12)
      at += 12 + frame.data.length
    }
    return bytes
  }

  // A string for the page (Firefox: our bytes must not reach page objects as such).
  const base64 = bytes => new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => { const url = String(reader.result || ''); resolve(url.slice(url.indexOf(';base64,') + 8)) }
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(new Blob([bytes]))
  })

  const MIN_HEARD = 1 // seconds of a line worth making a recording of
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

  // The stretch of start..end that played in one go: the run with the most of
  // the line (the newest, of equals), with up to pad seconds around it.
  // { id, sound: blocks, from, to (media s, within the padded line), heard (s of the line) }
  function stretchFor(start, end, pad = 0) {
    const from = start - pad
    const to = end + pad
    let best = null
    for (const id of new Set(blocks.map(block => block.run))) {
      const sound = blocks.filter(block => block.run === id && block.end > from && block.start < to)
      if (!sound.length) continue
      if (sound.some(block => Math.abs(block.rate - sound[0].rate) > 0.01)) continue
      const a = Math.max(from, sound[0].start)
      const b = Math.min(to, sound[sound.length - 1].end)
      const heard = Math.min(b, end) - Math.max(a, start)
      if (heard <= 0) continue
      if (!best || heard >= best.heard - 0.05) best = { id, sound, from: a, to: b, heard }
    }
    return best
  }

  // For Kelma's logs when a card gets no recording: what the buffer had.
  function describe(start, end) {
    const at = video ? `${video.currentTime.toFixed(1)} s${video.paused ? ' (paused)' : ''}` : 'no video'
    const runs = new Set(blocks.map(block => block.run)).size
    const heard = blocks.length ? `${blocks[0].start.toFixed(1)}–${blocks[blocks.length - 1].end.toFixed(1)} s in ${runs} stretch${runs === 1 ? '' : 'es'}` : 'nothing'
    const sound = !stream ? `no capture${soundError ? ` (${soundError})` : ''}` : `${context?.state || 'no context'}${source ? '' : ', no audio track'}`
    return `line ${start.toFixed(1)}–${end.toFixed(1)} s; video at ${at}; kept ${heard}; sound ${sound}; picture ${pictureOff ? 'off' : `${frames.length} frames`}`.slice(0, 240)
  }

  // What has played of start..end (media seconds), from the buffer, at once. The
  // whole line when it played through; else the part that played (heardBefore /
  // heardAfter: seconds of the line missing at its start / end).
  // Resolves { image, audio, audioMime, rate, heardBefore, heardAfter, video?,
  // videoMime?, videoLead?, videoFrom? }, or { image, missing, detail } when
  // (almost) none of it played, or null.
  async function take(start, end, { pad = 0.3 } = {}) {
    if (!video || stopped || !(end > start)) return null
    const image = picture() // the moment the learner chose
    const stretch = stretchFor(start, end, pad)
    if (!stretch || stretch.heard < MIN_HEARD) {
      return { image, missing: stream ? 'this line hasn\'t played yet' : 'Kelma can\'t hear this video', detail: describe(start, end) }
    }
    const sound = stretch.sound
    const rate = sound[0].rate
    // Cut the samples to the stretch (blocks are sampleRate samples per second of
    // wall time, rate seconds of media time per second of wall time).
    const perMedia = sampleRate / rate
    const firstStart = sound[0].start
    const total = sound.reduce((sum, block) => sum + block.samples.length, 0)
    const joined = new Int16Array(total)
    let offset = 0
    for (const block of sound) { joined.set(block.samples, offset); offset += block.samples.length }
    const cutFrom = Math.max(0, Math.round((stretch.from - firstStart) * perMedia))
    const cutTo = Math.min(total, Math.round((stretch.to - firstStart) * perMedia))
    const audioStart = firstStart + cutFrom / perMedia
    const audioEnd = firstStart + cutTo / perMedia
    // Speech needs no more than 24 kHz (the card's audio is 24 kHz): half the bytes.
    const factor = Math.max(1, Math.floor(sampleRate / 24000))
    const cut = joined.subarray(cutFrom, cutTo)
    const samples = factor > 1 ? new Int16Array(Math.floor(cut.length / factor)) : cut
    if (factor > 1) {
      for (let i = 0; i < samples.length; i++) {
        let sum = 0
        for (let k = 0; k < factor; k++) sum += cut[i * factor + k]
        samples[i] = Math.round(sum / factor)
      }
    }
    const missing = seconds => (seconds > 0.25 ? Math.round(seconds * 1000) / 1000 : 0)
    const result = {
      image,
      audio: await base64(wav(samples, Math.round(sampleRate / factor))),
      audioMime: 'audio/wav',
      rate,
      buffered: true,
      // Seconds of the line that aren't in the recording, at its start and end.
      heardBefore: missing(audioStart - start),
      heardAfter: missing(end - audioEnd)
    }
    // Picture: from the last keyframe at or before the sound's start (else the
    // first one after it), in a run that has the stretch (the newest such).
    if (!pictureOff && size) {
      let picked = []
      for (const id of [...new Set(frames.map(frame => frame.run))].reverse()) {
        const inRun = frames.filter(frame => frame.run === id)
        let first = -1
        for (let i = 0; i < inRun.length; i++) if (inRun[i].key && inRun[i].ts / 1e6 <= audioStart + 0.05) first = i
        if (first < 0) first = inRun.findIndex(frame => frame.key && frame.ts / 1e6 > audioStart && frame.ts / 1e6 < audioStart + 1.5)
        const candidate = first >= 0 ? inRun.slice(first).filter(frame => frame.ts / 1e6 <= audioEnd + 0.1) : []
        const covers = candidate.length > 1 && candidate[candidate.length - 1].ts / 1e6 >= audioEnd - 0.6
        const smooth = candidate.every((frame, i) => i === 0 || frame.ts - candidate[i - 1].ts < 1.5e6)
        if (covers && smooth) { picked = candidate; break }
      }
      if (picked.length) {
        result.video = await base64(ivf(picked, size.width, size.height))
        result.videoMime = 'video/x-ivf'
        // > 0: the picture starts this much before the sound; < 0: after it.
        result.videoLead = Math.round((audioStart - picked[0].ts / 1e6) * 1000) / 1000
        // Media seconds of its first frame.
        result.videoFrom = picked[0].ts / 1e6
      }
    }
    return result
  }

  // ---- The media tap (media-tap.js, in the page's own world): asked with an
  // event and answered with one at once, as text (which crosses between worlds).
  // Null when the page has no tap (no access before it loaded, or not a page).
  function askTap(type, request = {}) {
    const page = typeof window !== 'undefined' ? window : null
    if (!page || typeof page.dispatchEvent !== 'function' || typeof CustomEvent !== 'function') return null
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
    let answer = null
    const onAnswer = event => {
      try {
        const data = JSON.parse(String(event.detail || 'null'))
        if (data && data.id === id) answer = data.result
      } catch {}
    }
    try {
      page.addEventListener('kelma-tap-answer', onAnswer)
      page.dispatchEvent(new CustomEvent('kelma-tap-ask', { detail: JSON.stringify({ type, id, ...request }) }))
    } catch {} finally {
      try { page.removeEventListener('kelma-tap-answer', onAnswer) } catch {}
    }
    return answer
  }

  // A media event, or a rejection (the element's error, or too late).
  const happens = (target, type, ms) => new Promise((resolve, reject) => {
    const done = error => { clearTimeout(timer); target.removeEventListener(type, ok); target.removeEventListener('error', bad); if (error) reject(error); else resolve() }
    const ok = () => done(null)
    const bad = () => done(new Error('error'))
    const timer = setTimeout(() => done(new Error(type)), ms)
    target.addEventListener(type, ok)
    target.addEventListener('error', bad)
  })

  // A file's line start..end from a second copy of the file: an element of its
  // own that is never in the page and never heard (muted: only its captured
  // sound counts), played once through the line and kept like the learner's
  // video is. Resolves what take() gives, or null (a stream can't be opened
  // twice; a video the page can't hear can't be captured either).
  async function recordAgain(start, end) {
    const element = video
    const address = String(element?.currentSrc || '')
    // (Firefox records nothing from the learner's video, but can from the copy.)
    const firefox = typeof element?.captureStream !== 'function' && typeof element?.mozCaptureStream === 'function'
    if (!address || (!stream && !firefox) || element.mediaKeys || element.srcObject || end - start > AGAIN_MAX_SECONDS) return null
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null
    const copy = document.createElement('video')
    const second = create()
    try {
      // Muted, or (Firefox) heard only by its recording: mozCaptureStream keeps it from the speakers.
      copy.muted = !firefox
      copy.playsInline = true
      copy.preload = 'auto'
      copy.disableRemotePlayback = true
      if (element.crossOrigin !== null && element.crossOrigin !== undefined) copy.crossOrigin = element.crossOrigin
      // (A stream's address opens only once: it fails here, soon.)
      const opened = happens(copy, 'loadedmetadata', address.startsWith('blob:') ? 2500 : 8000)
      copy.src = address
      await opened
      const from = Math.max(0, start - 0.6)
      const there = happens(copy, 'seeked', 8000)
      copy.currentTime = from
      await there
      second.start(copy, { tap: false, copy: true })
      // (Firefox: no recording, no playing — an unmuted copy would be heard.)
      if (firefox && !second.state().stream) return null
      await copy.play()
      const until = Date.now() + (end - from + 1) * 1500 + 5000
      while (!stopped && video === element && !copy.ended && copy.currentTime < end + 0.45 && Date.now() < until) await sleep(100)
      copy.pause()
      await sleep(150) // the last frames come out of the encoder
      return await second.take(start, end)
    } catch {
      return null
    } finally {
      try { second.stop() } catch {}
      try { copy.pause(); copy.removeAttribute('src'); copy.load() } catch {}
    }
  }

  // The line start..end (media seconds) for a card, in the background: its sound
  // and picture from what the page's player has downloaded (played or not), else
  // from what has played, else (a file) from a silent copy played through the
  // line. tap: false leaves the downloaded part out (a Kelma page that doesn't
  // know it yet); again: false the silent copy.
  // Resolves, with the picture of this moment (image):
  // - downloaded: { lineStart, lineEnd, tapAudio: [{ data, offset }] (playable
  //   files that hold the line, in order; a file's own time + offset is media
  //   time), tapAudioMime, tapHasVideo (those files carry the picture too),
  //   tapVideo: [{ data, offset }]?, tapVideoMime?, or the picture that played:
  //   video (IVF)?, videoMime?, videoFrom? (media seconds of its first frame) };
  // - played: what take() gives;
  // - neither: { missing, detail }.
  async function takeLine(start, end, { tap = true, again = true } = {}) {
    if (!video || stopped || !(end > start)) return null
    const element = video
    const image = picture() // the moment the learner chose
    const held = part => (part ? Math.max(0, Math.min(part.to, end) - Math.max(part.from, start)) : 0)
    let tapped = null
    if (tap) {
      const request = { src: String(element.currentSrc || ''), from: start, to: end }
      tapped = askTap('take', request)
      // The player is still fetching the end of the line: a moment for it, while
      // more of it arrives (unless the whole line has played anyway).
      const all = stretchFor(start, end)
      const playedWhole = Boolean(all && all.from <= start + 0.05 && all.to >= end - 0.05)
      let stalled = 0
      for (let waited = 0; !playedWhole && tapped?.audio && tapped.audio.to < end - 0.05 && waited < 3000 && !stopped && video === element; waited += 500) {
        await sleep(500)
        const again = askTap('take', request)
        if (again?.audio && again.audio.to > tapped.audio.to + 0.01) { tapped = again; stalled = 0 } else if (++stalled >= 2) break
      }
    }
    let played = await take(start, end)
    if (!played) return null
    const seconds = taken => (taken?.audio ? (end - start) - (taken.heardBefore || 0) - (taken.heardAfter || 0) : 0)
    // Neither holds the whole line and nothing streams here: the silent copy.
    const downloaded = tapped?.audio?.parts?.length ? held(tapped.audio) : 0
    // (A tab in the background can't load the copy: browsers hold its media until it's shown.)
    const visible = typeof document === 'undefined' || document.visibilityState !== 'hidden'
    if (again && visible && !tapped?.streams && Math.max(downloaded, seconds(played)) < end - start - 0.3) {
      const copied = await recordAgain(start, end)
      if (seconds(copied) > seconds(played) + 0.25) played = copied
    }
    const playedSeconds = seconds(played)
    // (from, to: the media seconds a file holds, so its line can be cut out in the panel too.)
    const files = part => part.parts.map(file => ({ data: String(file.data || ''), offset: Number(file.offset) || 0, from: Number(file.from), to: Number(file.to) }))
    // The downloaded line, unless more of it has played than was kept of it (its
    // sound is the video's own, at its natural speed).
    if (tapped?.audio?.parts?.length && held(tapped.audio) >= MIN_HEARD && held(tapped.audio) >= playedSeconds - 0.25) {
      const result = {
        image,
        lineStart: start,
        lineEnd: end,
        tapAudio: files(tapped.audio),
        tapAudioMime: String(tapped.audio.mime || ''),
        tapHasVideo: tapped.audio.hasVideo === true,
        // Seconds of the line that weren't downloaded either (the server measures them again).
        heardBefore: Math.max(0, Math.round((tapped.audio.from - start) * 1000) / 1000),
        heardAfter: Math.max(0, Math.round((end - tapped.audio.to) * 1000) / 1000)
      }
      if (tapped.video?.parts?.length) Object.assign(result, { tapVideo: files(tapped.video), tapVideoMime: String(tapped.video.mime || '') })
      else if (!result.tapHasVideo && played.video) Object.assign(result, { video: played.video, videoMime: played.videoMime, videoFrom: played.videoFrom })
      return result
    }
    if (played.audio) return { ...played, image }
    return { image, missing: played.missing, detail: `${played.detail}; downloaded: ${tap ? (tapped?.state || 'not watched on this page') : 'not asked for'}`.slice(0, 400) }
  }

  return { start, stop, take, takeLine, describe, picture, state: () => ({ blocks: blocks.length, frames: frames.length, pictureOff, soundRun, frameRun, size, stream: Boolean(stream), tracks: stream?.getAudioTracks?.().map(track => track.readyState).join(',') || '', context: context?.state || 'none', source: Boolean(source), soundError }) }
})()
globalThis.KelmaSceneBuffer = KelmaSceneBuffer

// Run (scripting.executeScript, every frame of a Kelma tab) to keep a buffer in
// the embedded player's frame (Immersion's YouTube video). Self-contained: only
// the matching frame answers true; it follows the player's <video> as it comes.
/* exported kelmaArmSceneBuffer, kelmaTakeSceneBuffer */
// eslint-disable-next-line no-unused-vars
function kelmaArmSceneBuffer(request) {
  if (request?.hosts && !new RegExp(request.hosts).test(location.hostname)) return false
  if (request?.path && !new RegExp(request.path).test(location.pathname)) return false
  if (request?.videoId && !location.pathname.includes(String(request.videoId))) return false
  if (!globalThis.__kelmaSceneArmed) {
    const follow = () => {
      const video = document.querySelector('video')
      if (video) globalThis.KelmaSceneBuffer?.start(video)
    }
    follow()
    globalThis.__kelmaSceneArmed = setInterval(follow, 1000)
  }
  return true
}

// The same frame's line start..end, from what its player downloaded or from what
// played (takeLine), or null (self-contained).
// eslint-disable-next-line no-unused-vars
async function kelmaTakeSceneBuffer(request) {
  if (request?.hosts && !new RegExp(request.hosts).test(location.hostname)) return null
  if (request?.path && !new RegExp(request.path).test(location.pathname)) return null
  if (request?.videoId && !location.pathname.includes(String(request.videoId))) return null
  const video = document.querySelector('video')
  if (video?.closest?.('.ad-showing, .ad-interrupting')) return null
  const buffer = globalThis.KelmaSceneBuffer
  if (!buffer) return null
  const taken = await buffer.takeLine(Number(request.start), Number(request.end), { tap: request.tap !== false }).catch(() => null)
  return taken || null
}
