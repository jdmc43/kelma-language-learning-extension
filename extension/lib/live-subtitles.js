// Live subtitles (as Kelma Media Helper's): Whisper on the learner's computer
// (stt-worker.js) writes down the video's audio as it plays. It runs in a
// worker; when the worker can't reach the graphics card but a page can (seen in
// Firefox), the same code runs in a hidden extension page (stt.html) instead.
// Costly, so only while asked. Nothing leaves the browser; the model is
// downloaded once from Hugging Face and cached.

// How well the small Whisper models that keep up live do per language, from
// the published Whisper benchmarks (kelma.tech's utils/liveTranscription.js).
const GOOD = ['English', 'Spanish', 'Italian', 'Portuguese', 'German', 'French', 'Russian', 'Japanese', 'Dutch', 'Polish',
  'Swedish', 'Korean', 'Chinese', 'Indonesian', 'Ukrainian', 'Czech']
const ROUGH = ['Turkish', 'Romanian', 'Danish', 'Norwegian', 'Finnish', 'Hungarian', 'Greek', 'Vietnamese', 'Malay', 'Hindi',
  'Arabic', 'Persian', 'Hebrew', 'Thai']
const CODES = {
  English: 'en', Spanish: 'es', Chinese: 'zh', Hindi: 'hi', Arabic: 'ar', French: 'fr', Bengali: 'bn', Portuguese: 'pt', Russian: 'ru',
  Japanese: 'ja', German: 'de', Korean: 'ko', Turkish: 'tr', Italian: 'it', Vietnamese: 'vi', Indonesian: 'id', Urdu: 'ur', Persian: 'fa',
  Polish: 'pl', Ukrainian: 'uk', Dutch: 'nl', Thai: 'th', Greek: 'el', Hebrew: 'he', Romanian: 'ro', Swedish: 'sv', Tagalog: 'tl',
  Tamil: 'ta', Telugu: 'te', Marathi: 'mr', Malay: 'ms', Hungarian: 'hu', Czech: 'cs', Cantonese: 'zh', Swahili: 'sw', Finnish: 'fi',
  Danish: 'da', Norwegian: 'no', Latin: 'la', 'Classical Greek': 'el'
}
export const whisperLanguage = language => CODES[String(language || '').trim()] || ''

/** { level: 'good' | 'rough' | 'poor', text } for the language studied (and its dialect). */
export function liveQuality(language, dialect = '') {
  const name = String(language || '').trim()
  if (!name) return { level: 'poor', text: 'Choose the language you study first.' }
  if (dialect) return { level: 'poor', text: `Works poorly for ${dialect}: live models write dialects as broken standard ${name}.` }
  if (GOOD.includes(name)) return { level: 'good', text: `Works well for ${name}, with occasional mistakes.` }
  if (ROUGH.includes(name)) return { level: 'rough', text: `Rough for ${name}: you get the gist, with frequent mistakes. Check words before making cards.` }
  return { level: 'poor', text: `Works poorly for ${name}: live models know too little of it.` }
}

/**
 * @param {(status: object) => void} options.onStatus { state: 'loading' | 'listening' | 'error' | 'off', phase, progress, loadedMB, totalMB, device, error }
 * @param {(result: { commit: object[], partial: object | null, ms, behind }) => void} options.onResult
 */
export function createLiveEngine({ onStatus, onResult }) {
  const live = { engine: null, on: false, options: null, pageGpu: null, preferPage: false }

  function pageReachesGpu() {
    live.pageGpu ||= (async () => {
      if (!navigator.gpu?.requestAdapter) return false
      const adapter = await Promise.race([navigator.gpu.requestAdapter().catch(() => null), new Promise(resolve => setTimeout(() => resolve(null), 4000))])
      return Boolean(adapter)
    })()
    return live.pageGpu
  }

  function onEngineMessage(data) {
    if (data?.type === 'status') {
      // The worker ended up on the processor: a page may reach the graphics card.
      if (live.engine?.kind === 'worker' && data.device === 'wasm' && data.phase === 'downloading' && !live.engine.checkedPage) {
        live.engine.checkedPage = true
        void pageReachesGpu().then(ok => { if (ok && live.on && live.engine?.kind === 'worker') { live.preferPage = true; restart() } })
      }
      onStatus(data)
    } else if (data?.type === 'result' && live.on) {
      onResult({ commit: data.commit || [], partial: data.partial || null, ms: data.ms, behind: data.behind, device: data.device })
    }
  }

  function workerEngine() {
    const worker = new Worker('stt-worker.js', { type: 'module' })
    worker.onmessage = ({ data }) => onEngineMessage(data)
    worker.onerror = event => onStatus({ state: 'error', error: String(event?.message || 'The speech model could not start.') })
    return { kind: 'worker', post: (message, transfer = []) => worker.postMessage(message, transfer), stop: () => worker.terminate() }
  }

  function pageEngine() {
    const frame = document.createElement('iframe')
    frame.src = 'stt.html'
    frame.hidden = true
    frame.setAttribute('aria-hidden', 'true')
    const queue = []
    let ready = false
    const onMessage = event => { if (event.source === frame.contentWindow && event.data?.kelmaStt) onEngineMessage(event.data) }
    window.addEventListener('message', onMessage)
    frame.addEventListener('load', () => {
      ready = true
      for (const [message, transfer] of queue.splice(0)) frame.contentWindow.postMessage(message, location.origin, transfer)
    }, { once: true })
    document.body.append(frame)
    return {
      kind: 'page',
      post: (message, transfer = []) => { if (ready) frame.contentWindow.postMessage(message, location.origin, transfer); else queue.push([message, transfer]) },
      stop: () => { window.removeEventListener('message', onMessage); frame.remove() }
    }
  }

  function start(options = {}) {
    try {
      live.on = true
      live.options = { model: options.model === 'accurate' ? 'accurate' : 'fast', language: String(options.language || '').slice(0, 12) }
      if (!live.engine) live.engine = live.preferPage ? pageEngine() : workerEngine()
      live.engine.post({ type: 'start', ...live.options, ...(live.engine.kind === 'page' ? { device: 'webgpu' } : {}) })
    } catch (error) {
      live.on = false
      onStatus({ state: 'error', error: `The speech model could not start: ${String(error?.message || error).slice(0, 160)}` })
    }
  }
  function restart() {
    live.engine?.stop()
    live.engine = null
    if (live.on) start(live.options)
  }
  function stop() {
    live.on = false
    live.engine?.post({ type: 'stop' })
    onStatus({ state: 'off' })
  }

  // From the line on the video: its audio (16 kHz PCM, base64), a jump, or trouble.
  function fromPage(message) {
    if (!live.on || !live.engine) return
    if (message.type === 'audio' && typeof message.data === 'string') {
      const bytes = Uint8Array.from(atob(message.data), char => char.charCodeAt(0))
      const pcm = new Int16Array(bytes.buffer)
      const samples = new Float32Array(pcm.length)
      for (let i = 0; i < pcm.length; i++) samples[i] = pcm[i] / 0x7fff
      live.engine.post({ type: 'audio', samples, end: Number(message.end) || 0 }, [samples.buffer])
    } else if (message.type === 'audio-reset') live.engine.post({ type: 'reset', time: Number(message.time) || 0 })
    else if (message.type === 'listen-error') onStatus({ state: 'error', code: message.code, error: String(message.message || '') })
    else if (message.type === 'listening') onStatus({ state: 'hearing' })
  }

  return { start, stop, fromPage, get on() { return live.on } }
}
