// The sound of a tab, kept for a while (Chrome's tab capture), for the cards of
// a copy-protected video (Netflix, Prime Video, Disney+, Max…): its player can't
// be read, but what the tab plays can. Nothing replays — a line heard is cut out
// of what was kept, by the times the page reported while it played.
// The learner still hears the tab: the captured sound is played back here.

const RATE = 24_000 // kept as 16-bit mono at this rate (≈ 7 MB for 150 s)

/** WAV (16-bit mono PCM) as base64. */
export function wavBase64(samples, sampleRate = RATE) {
  const bytes = new Uint8Array(44 + samples.length * 2)
  const view = new DataView(bytes.buffer)
  const text = (at, value) => { for (let i = 0; i < value.length; i++) bytes[at + i] = value.charCodeAt(i) }
  text(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVE')
  text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  text(36, 'data'); view.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, samples[i], true)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

/**
 * When the media seconds start..end last played straight through, from the page's
 * samples [[wallMs, mediaSeconds, rate (0: paused)]…]: { from, to } (wall ms), or null.
 */
export function playedWindow(samples, start, end, { tolerance = 0.35 } = {}) {
  const list = Array.isArray(samples) ? samples : []
  // Walk back through runs of samples where the media moved with the clock.
  let runEnd = list.length - 1
  while (runEnd > 0) {
    let first = runEnd
    while (first > 0) {
      const [wallA, mediaA, rateA] = list[first - 1]
      const [wallB, mediaB] = list[first]
      const expected = ((wallB - wallA) / 1000) * rateA
      if (!(rateA > 0) || Math.abs((mediaB - mediaA) - expected) > tolerance) break
      first--
    }
    if (first < runEnd) {
      const [wall0, media0, rate0] = list[first]
      const [, mediaN] = list[runEnd]
      if (media0 <= start + 0.05 && mediaN >= end - 0.05) {
        const rate = rate0 || 1
        // Within the run: the clock at a media time (the samples around it).
        const at = media => {
          for (let i = first; i < runEnd; i++) {
            const [wa, ma] = list[i]
            const [wb, mb] = list[i + 1]
            if (media >= ma && media <= mb) return wa + ((media - ma) / Math.max(1e-6, mb - ma)) * (wb - wa)
          }
          return wall0 + ((media - media0) / rate) * 1000
        }
        return { from: Math.round(at(Math.max(start, media0))), to: Math.round(at(Math.min(end, mediaN))) }
      }
    }
    runEnd = first - 1
  }
  return null
}

/** Samples at `rate` from chunks [{ wall (ms of the first sample), samples: Int16Array }] between two wall times. */
export function cutChunks(chunks, from, to, rate = RATE) {
  const length = Math.max(0, Math.round(((to - from) / 1000) * rate))
  const out = new Int16Array(length)
  let filled = 0
  for (const chunk of chunks) {
    const at = Math.round(((chunk.wall - from) / 1000) * rate) // where the chunk's first sample falls
    const first = Math.max(0, -at)
    const last = Math.min(chunk.samples.length, length - at)
    if (last <= first) continue
    out.set(chunk.samples.subarray(first, last), at + first)
    filled += last - first
  }
  return filled ? out : null
}

const api = globalThis.browser ?? globalThis.chrome

/** Whether this browser can capture a tab's sound (Chrome; the permission is asked when it's turned on). */
export const tabAudioSupported = () => Boolean(globalThis.AudioWorkletNode && navigator.mediaDevices?.getUserMedia) &&
  (typeof api?.tabCapture?.getMediaStreamId === 'function' || (api?.runtime?.getManifest?.().optional_permissions || []).includes('tabCapture'))

/** Asks for the permission, from the learner's click. */
export async function allowTabAudio() {
  if (typeof api?.tabCapture?.getMediaStreamId === 'function') return true
  const granted = await api.permissions.request({ permissions: ['tabCapture'] }).catch(() => false)
  return granted && typeof api?.tabCapture?.getMediaStreamId === 'function'
}

export function createTabAudio({ keepSeconds = 150, onChange = () => {} } = {}) {
  let stream = null
  let context = null
  let tabId = null
  let chunks = []

  function stop() {
    stream?.getTracks().forEach(track => track.stop())
    void context?.close().catch(() => {})
    stream = null
    context = null
    tabId = null
    chunks = []
    onChange()
  }

  async function start(id) {
    if (stream && tabId === id) return
    stop()
    const streamId = await new Promise((resolve, reject) => {
      api.tabCapture.getMediaStreamId({ targetTabId: id }, value => {
        const error = api.runtime.lastError
        if (error || !value) reject(new Error(/invoked|activeTab|permission/i.test(error?.message || '')
          ? 'Click Kelma’s toolbar button once on this tab, so it may record the tab’s sound.'
          : error?.message || 'The tab’s sound can’t be recorded.'))
        else resolve(value)
      })
    })
    const next = await navigator.mediaDevices.getUserMedia({ audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } }, video: false })
    const audio = new AudioContext({ latencyHint: 'interactive' })
    await audio.resume().catch(() => {})
    // The tab is silent while captured: what's captured plays here. If it can't
    // play (the panel may not start sound), capture stops and the tab is heard again.
    if (audio.state !== 'running') {
      next.getTracks().forEach(track => track.stop())
      void audio.close()
      throw new Error('The panel couldn’t play the tab’s sound, so it isn’t recorded.')
    }
    await audio.audioWorklet.addModule(api.runtime.getURL('tab-audio-worklet.js'))
    const source = audio.createMediaStreamSource(next)
    source.connect(audio.destination)
    const tap = new AudioWorkletNode(audio, 'kelma-tab-audio', { processorOptions: { rate: RATE } })
    tap.port.onmessage = ({ data }) => {
      // The chunk's first sample, on the wall clock (the page reports media times the same way).
      const stamp = audio.getOutputTimestamp()
      const wall = performance.timeOrigin + stamp.performanceTime + (data.frame / audio.sampleRate - stamp.contextTime) * 1000
      chunks.push({ wall, samples: data.samples })
      const oldest = Date.now() - keepSeconds * 1000
      while (chunks.length && chunks[0].wall < oldest) chunks.shift()
    }
    source.connect(tap)
    next.getAudioTracks()[0]?.addEventListener('ended', stop)
    stream = next
    context = audio
    tabId = id
    onChange()
  }

  return {
    start,
    stop,
    get tabId() { return tabId },
    get active() { return Boolean(stream) },
    /** The line played between two wall times (ms), as WAV, or null. */
    take(from, to) {
      const samples = cutChunks(chunks, from, to)
      return samples ? { audio: wavBase64(samples), audioMime: 'audio/wav', seconds: samples.length / RATE } : null
    }
  }
}
