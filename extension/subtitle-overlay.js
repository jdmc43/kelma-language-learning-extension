// The subtitle line over the page's video, and the panel's link to that video
// (seeking, pausing, and the scene a card takes). Presentation and pointer
// behavior follow Kelma Media Helper's player.js. Runs in the isolated world of
// a tab the learner studies; the media tap (media-tap.js) runs in the page's world.
/* global KelmaSceneBuffer */
;(() => {
  if (globalThis.__lleSubtitleBridge) return
  const api = globalThis.browser ?? globalThis.chrome
  globalThis.__lleSubtitleBridge = true

  const STYLE = `
    :host { all: initial; }
    .box { position: fixed; z-index: 2147483647; display: flex; align-items: center; justify-content: center; gap: 6px; width: max-content;
      font: 600 var(--size, 22px)/1.35 system-ui, -apple-system, "Segoe UI", sans-serif; color: #fff; pointer-events: none; box-sizing: border-box; }
    .box > * { pointer-events: auto; }
    .line { max-width: 100%; min-width: 0; user-select: none; -webkit-user-select: none; touch-action: none;
      background: rgba(0, 0, 0, var(--bg, 0.74)); border-radius: 10px; transition: filter .15s; padding: 0.22em 0.55em; text-align: center; text-shadow: 0 1px 2px rgba(0,0,0,.6);
      white-space: pre-wrap; overflow-wrap: anywhere; }
    .grip { all: unset; pointer-events: auto; cursor: grab; width: 1.1em; height: 1.5em; border-radius: 6px; display: grid; place-items: center;
      font-size: 0.75em; color: rgba(255,255,255,.85); background: rgba(0,0,0,.55); opacity: 0; transition: opacity .15s; touch-action: none; }
    .box:hover .grip, .box.moving .grip { opacity: 1; }
    .box.moving .grip { cursor: grabbing; }
    .w { cursor: pointer; border-radius: 6px; padding: 0 0.08em; }
    .w:hover { background: rgba(255, 255, 255, 0.22); }
    /* Romanization under each word ('both'): the line wraps word by word. */
    .line.both { line-height: 1.15; }
    .w.r { display: inline-flex; flex-direction: column; align-items: center; vertical-align: bottom; margin: 0.08em 0; }
    .w.r .rt { font-size: 0.56em; font-weight: 500; opacity: 0.92; letter-spacing: 0.01em; }
    /* Blurred until pointed at (listening practice). */
    .line.blur { filter: blur(0.3em); }
    .box:hover .line.blur, .line.blur:focus-within { filter: none; }
    /* A short notice over the line (a shortcut's effect). */
    .notice { position: fixed; z-index: 2147483647; padding: 6px 12px; border-radius: 999px; background: rgba(16, 20, 18, 0.9); color: #f2f5f3;
      font: 600 13px/1.3 system-ui, -apple-system, "Segoe UI", sans-serif; pointer-events: none; transition: opacity .2s; }
    .notice.gone { opacity: 0; }
    /* Reading aids: furigana over kanji, a colour per Mandarin tone. */
    ruby rt { font-size: 0.5em; font-weight: 500; opacity: 0.9; }
    .t1 { color: #f87171; } .t2 { color: #4ade80; } .t3 { color: #60a5fa; } .t4 { color: #c084fc; } .t5 { color: #d1d5db; }
    /* The translation line (when the learner turned it on), under the line. */
    .tr { display: block; margin-top: 0.15em; font-size: 0.72em; font-weight: 500; opacity: 0.85; }
    /* Punctuation stays level with the words above their romanization. */
    .line.both .p { display: inline-flex; flex-direction: column; vertical-align: bottom; margin: 0.08em 0; }
    .line.both .p::after { content: '\\00a0'; font-size: 0.56em; }
    .s-new { background: rgba(156, 150, 138, 0.34); box-shadow: inset 0 -3px 0 rgba(194, 185, 168, 0.9); }
    .s-learning { background: rgba(42, 138, 89, 0.34); box-shadow: inset 0 -3px 0 rgba(82, 184, 129, 0.95); }
    .s-young { background: rgba(111, 211, 155, 0.26); box-shadow: inset 0 -3px 0 rgba(132, 222, 176, 0.92); }
    .s-mature { box-shadow: inset 0 -3px 0 rgba(111, 211, 155, 0.82); }
    .s-ignore { opacity: 0.6; }
    /* A word that would be a new lemma (its lemma isn't among the learner's words): a green dot. */
    .w.nl { position: relative; }
    .w.nl::after { content: ''; position: absolute; left: 50%; top: 0; width: 0.26em; height: 0.26em; min-width: 4px; min-height: 4px;
      transform: translate(-50%, -55%); border-radius: 999px; background: #6fd39b; box-shadow: 0 0 0 1px rgba(0,0,0,.45); pointer-events: none; }
    .w.sel, .w.on { background: rgba(111, 211, 155, 0.38); box-shadow: none; }
    .nav { all: unset; pointer-events: auto; cursor: pointer; width: 1.5em; height: 1.5em; border-radius: 999px; background: rgba(0, 0, 0, 0.55); color: #fff;
      display: grid; place-items: center; font-size: 0.8em; opacity: 0; transition: opacity .15s; }
    .nav, .grip { flex: none; }
    .box:hover .nav { opacity: 1; }
    .nav:focus-visible, .grip:focus-visible, .w:focus-visible { opacity: 1; outline: 2px solid #6fd39b; }
    @media (hover: none) { .grip, .nav { opacity: 0.85; } }
    /* Fullscreen: the inspector inside the page (the side panel is hidden then). */
    .pop { position: fixed; z-index: 2147483647; box-sizing: border-box; width: min(380px, 92vw); padding: 14px 14px 12px; display: grid; gap: 10px;
      border-radius: 12px; background: rgba(22, 21, 19, 0.96); color: #ecebe6; box-shadow: 0 18px 50px rgba(0,0,0,.5), 0 0 0 1px rgba(255,255,255,.1);
      font: 500 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; text-align: start; pointer-events: auto; }
    .pop * { box-sizing: border-box; }
    .pop-head { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: start; gap: 4px; }
    .pop-word { font-size: 24px; font-weight: 700; line-height: 1.2; overflow-wrap: anywhere; }
    .pop-roman { margin-top: 2px; color: rgba(236,235,230,.72); font-size: 14px; }
    .pop-icon { all: unset; display: grid; place-items: center; width: 32px; height: 32px; border-radius: 50%; color: rgba(236,235,230,.82); cursor: pointer; }
    .pop-icon:hover { background: rgba(255,255,255,.12); color: #fff; }
    .pop-icon svg { width: 18px; height: 18px; }
    .pop-chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .pop-chip { all: unset; padding: 4px 11px; border-radius: 999px; background: rgba(255,255,255,.1); font-size: 13.5px; cursor: pointer; }
    .pop-chip:hover { background: rgba(255,255,255,.18); }
    .pop-chip[aria-pressed="true"] { background: rgba(111,211,155,.26); box-shadow: inset 0 0 0 1px rgba(111,211,155,.78); }
    .pop-note { color: rgba(236,235,230,.64); font-size: 12.5px; }
    .pop-states { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 3px; padding: 3px; border-radius: 8px; background: rgba(255,255,255,.07); }
    .pop-state { all: unset; display: flex; align-items: center; justify-content: center; gap: 5px; min-height: 30px; border-radius: 6px; font-size: 12px; font-weight: 600; color: rgba(236,235,230,.82); cursor: pointer; }
    .pop-state::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: var(--c); }
    .pop-state:hover { background: rgba(255,255,255,.08); }
    .pop-state[aria-checked="true"] { background: rgba(255,255,255,.14); color: #fff; box-shadow: inset 0 0 0 1px var(--c); }
    .pop-make { all: unset; display: grid; place-items: center; min-height: 38px; border-radius: 7px; border: 1px solid #34875a; background: linear-gradient(to bottom, #5ec48c 0%, #44a671 100%); box-shadow: inset 0 1px 0 rgba(255,255,255,.26), 0 2px 0 #276e47; color: #0e1e15; font-weight: 700; cursor: pointer; }
    .pop-make:hover { background: linear-gradient(to bottom, #70d49d 0%, #51b67f 100%); }
    .pop-status { color: rgba(236,235,230,.75); font-size: 12.5px; }
    .pop-status.error { color: #fca5a5; }
    .pop :focus-visible { outline: 2px solid #6fd39b; outline-offset: 2px; }
    [hidden] { display: none !important; }`

  // The same words and keys as the panel (lib/words.js).
  const WORD = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’ʼ‐‑\u200c-][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu
  const MARKS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED\u0640]/g
  const keyOf = word => word.replace(MARKS, '').toLocaleLowerCase()
  // Languages written without spaces: their runs are split into words by the browser (as lib/words.js).
  const UNSPACED_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
  const NEW_LEMMA_TITLE = 'A new lemma: a card for this word (or marking it) adds one'
  // The romanization with the word's capitals (as lib/romanization.js).
  const matchCase = (text, roman) => {
    if (!roman || text === text.toLowerCase()) return roman
    if ([...text].length > 1 && text === text.toUpperCase()) return roman.toUpperCase()
    const first = [...text][0]
    return first !== first.toLowerCase() ? roman[0].toUpperCase() + roman.slice(1) : roman
  }

  const area = video => {
    const rect = video.getBoundingClientRect()
    return rect.width * rect.height
  }

  function pickVideo() {
    return [...document.querySelectorAll('video')].filter(video => area(video) > 0)
      .sort((a, b) => Number(!b.paused) - Number(!a.paused) || area(b) - area(a))[0] || null
  }

  function pictureRect(video) {
    const box = video.getBoundingClientRect()
    if (!video.videoWidth || !video.videoHeight || !box.width || !box.height) return box
    const fit = getComputedStyle(video).objectFit
    if (fit !== 'contain' && fit !== 'scale-down') return box
    const scale = Math.min(fit === 'scale-down' ? 1 : Infinity, box.width / video.videoWidth, box.height / video.videoHeight)
    const width = video.videoWidth * scale
    const height = video.videoHeight * scale
    const left = box.left + (box.width - width) / 2
    const top = box.top + (box.height - height) / 2
    return { left, top, width, height, right: left + width, bottom: top + height }
  }

  // Cues arrive sorted. The last cue to start wins when two cues overlap.
  function cueAt(cues, prefixEnd, time) {
    let lo = 0
    let hi = cues.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (cues[mid].start <= time) lo = mid + 1
      else hi = mid
    }
    for (let i = lo - 1; i >= 0 && prefixEnd[i] > time; i--) {
      if (cues[i].end > time) return i
    }
    return -1
  }

  // A subtitle file dropped on the page's video goes to the panel (as with
  // asbplayer): works from the moment the panel follows the tab.
  const SUBTITLE_FILE = /\.(srt|vtt|ass|ssa|ttml|dfxp|xml|sbv)$/i
  const overVideo = (x, y) => [...document.querySelectorAll('video')].some(video => {
    const rect = video.getBoundingClientRect()
    return rect.width > 0 && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
  })
  addEventListener('dragover', event => {
    if (!Array.from(event.dataTransfer?.types || []).includes('Files') || !overVideo(event.clientX, event.clientY)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }, true)
  addEventListener('drop', event => {
    const file = event.dataTransfer?.files?.[0]
    if (!file || !SUBTITLE_FILE.test(file.name) || !overVideo(event.clientX, event.clientY)) return
    event.preventDefault()
    event.stopPropagation()
    if (file.size > 4 * 1024 * 1024) return
    void file.text().then(text => api.runtime.sendMessage({ type: 'lle-dropped-subtitles', name: file.name, text })).catch(() => {})
  }, true)

  // In Kelma's player (an extension page, where nothing can be injected) the
  // panel connects by name, for this tab only.
  const extensionPage = /-extension:$/.test(location.protocol)
  let myTabId = null
  if (extensionPage) void api.tabs?.getCurrent?.().then(current => { myTabId = current?.id ?? null }, () => {})

  let stopCurrent
  api.runtime.onConnect.addListener(port => {
    const name = extensionPage ? `kelma-subtitle-overlay@${myTabId}` : 'kelma-subtitle-overlay'
    if (port.name !== name || port.sender?.id !== api.runtime.id) return
    stopCurrent?.()
    const host = document.createElement('kelma-subtitles')
    const root = host.attachShadow({ mode: 'open' })
    const style = document.createElement('style')
    style.textContent = STYLE
    const box = document.createElement('div')
    box.className = 'box'
    box.hidden = true
    const makeButton = (className, text, label) => {
      const button = document.createElement('button')
      button.className = className
      button.type = 'button'
      button.title = label
      button.setAttribute('aria-label', label)
      button.textContent = text
      return button
    }
    const grip = makeButton('grip', '⠿', 'Drag to move the subtitles. Double-click to reset.')
    const mine = makeButton('nav', '+', 'Make a card from this line (Ctrl Shift X)')
    const prev = makeButton('nav', '‹', 'Previous line')
    const next = makeButton('nav', '›', 'Next line')
    const line = document.createElement('div')
    line.className = 'line'
    line.dir = 'auto'
    box.append(grip, mine, prev, line, next)
    const pop = document.createElement('div')
    pop.className = 'pop'
    pop.setAttribute('role', 'dialog')
    pop.setAttribute('aria-label', 'Word')
    pop.hidden = true
    root.append(style, box, pop)

    let video
    let position = null
    let dragging = null
    let selecting = null
    let lastTapped = null
    let index = -1
    let cues = []
    let prefixEnd = []
    let states = {}
    let lemmas = new Set() // words that would be a new lemma (new-lemma dots, when shown)
    let phrases = {} // cue index -> the learner's phrases in it: [[first word, last word, state]]
    let segmenter = null // for a language written without spaces
    let splits = {} // a line written without spaces: the words the learner's word list found in it (line -> parts)
    let inspected = null // what the panel's inspector shows (fullscreen: shown here)
    let popOpen = false
    // Playback options: pause at each line's end, pause on a tap, speed, the
    // subtitles' timing (seconds later than the video), the translation line.
    let options = {
      autoPause: false, pauseAt: 'end', pauseOnTap: true, rate: 1, offset: 0, translation: false, readingAids: false,
      condensed: false, fastForward: false, repeat: 0, show: 'always', blur: false, size: 1, background: 0.74, place: 'bottom', shortcuts: true,
      hoverPause: false
    }
    let hoverPaused = false // the pointer on the line paused the video (it plays again as the pointer leaves)
    let repeatsLeft = 0 // the current line, played again this many more times
    let repeatFor = -1
    let pausedAtStart = -1 // the line auto-pause stopped at as it began
    let fastForwarding = false
    let hiddenByKey = false // ↓ hides the subtitles until pressed again
    let translations = {} // cue index -> its translation
    let readings = {} // word -> reading aid parts ({ t, r } furigana, { t, tone })
    let autoPausedAt = -1 // the line auto-pause last stopped at
    let partial = null // live subtitles: the line still being heard { start, text }
    let shownPartial = '' // …shown now (it can't be tapped until it's finished)
    let roman = { mode: 'off', map: {} } // romanization: 'off', 'both' (under each word) or 'romanized' (instead)
    let visible = true
    let frame
    let lastVideoCheck = -Infinity
    let lastState = ''
    let stopped = false
    // (Kelma's player: another file is another page.)
    const pageKey = () => location.pathname + (location.pathname === '/watch' && /(^|\.)youtube\.com$/.test(location.hostname)
      ? `?v=${new URLSearchParams(location.search).get('v') || ''}` : location.search) + (extensionPage ? location.hash : '')
    const originalPage = pageKey()

    const send = message => {
      try { port.postMessage(message) } catch { stop() }
    }
    // ---- Live subtitles: the video's audio, to the panel's speech model ----
    // 16 kHz mono, with the video's time; nothing leaves the learner's computer.
    // Only while asked and while the video plays.
    const AUDIO_RATE = 16000
    let listening = null
    let wantListening = false
    function toBase64(samples) {
      const pcm = new Int16Array(samples.length)
      for (let i = 0; i < samples.length; i++) pcm[i] = Math.max(-1, Math.min(1, samples[i])) * 0x7fff
      const bytes = new Uint8Array(pcm.buffer)
      let binary = ''
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      return btoa(binary)
    }
    function startListening() {
      stopListening()
      wantListening = true
      if (!ensureVideo()) return // it comes later: follow() starts listening then
      const element = video
      let stream
      const firefox = typeof element.captureStream !== 'function' && typeof element.mozCaptureStream === 'function'
      try {
        stream = firefox ? element.mozCaptureStream() : element.captureStream()
      } catch {
        send({ type: 'listen-error', code: 'blocked', message: 'This video’s audio comes from another site, so the browser won’t let Kelma hear it.' })
        return
      }
      const context = new AudioContext()
      const ratio = context.sampleRate / AUDIO_RATE
      let pending = new Float32Array(0)
      let out = []
      let outCount = 0
      let quietSince = 0
      let warned = false
      const processor = context.createScriptProcessor(4096, 1, 1)
      processor.channelCountMode = 'explicit'
      processor.channelCount = 1
      const mute = context.createGain()
      mute.gain.value = 0
      let source = null
      let sourceTrack = null
      // The stream's audio track changes when playback starts (and with the
      // player's own tracks): the line always listens to the current one.
      const connectAudio = () => {
        const track = stream.getAudioTracks().find(item => item.readyState === 'live')
        if (!track || track === sourceTrack) return
        try { source?.disconnect() } catch {}
        sourceTrack = track
        source = context.createMediaStreamSource(new MediaStream([track]))
        source.connect(processor)
        // Firefox moves the captured audio out of the element: it plays from here.
        if (firefox) source.connect(context.destination)
      }
      processor.onaudioprocess = event => {
        if (element.paused || element.seeking) return
        const input = event.inputBuffer.getChannelData(0)
        const joined = new Float32Array(pending.length + input.length)
        joined.set(pending)
        joined.set(input, pending.length)
        const count = Math.floor(joined.length / ratio)
        const samples = new Float32Array(count)
        let peak = 0
        for (let i = 0; i < count; i++) {
          const from = Math.floor(i * ratio)
          const to = Math.max(from + 1, Math.floor((i + 1) * ratio))
          let sum = 0
          for (let at = from; at < to; at++) sum += joined[at]
          samples[i] = sum / (to - from)
          peak = Math.max(peak, Math.abs(samples[i]))
        }
        pending = joined.slice(Math.floor(count * ratio))
        // Only zeros while the video plays: the browser is holding the audio back.
        if (peak === 0 && !element.muted) {
          quietSince ||= Date.now()
          if (!warned && Date.now() - quietSince > 5000) {
            warned = true
            send({ type: 'listen-error', code: 'silent', message: 'Kelma hears only silence from this video. Its audio may come from another site, which the browser keeps private.' })
          }
        } else quietSince = 0
        out.push(samples)
        outCount += samples.length
        if (outCount >= AUDIO_RATE / 4) {
          const chunk = new Float32Array(outCount)
          let offset = 0
          for (const part of out) { chunk.set(part, offset); offset += part.length }
          out = []
          outCount = 0
          send({ type: 'audio', end: element.currentTime - options.offset, data: toBase64(chunk) })
        }
      }
      processor.connect(mute)
      mute.connect(context.destination)
      connectAudio()
      // Players add the audio track a moment later (MSE).
      stream.addEventListener?.('addtrack', connectAudio)
      const onSeeked = () => { pending = new Float32Array(0); out = []; outCount = 0; send({ type: 'audio-reset', time: element.currentTime - options.offset }) }
      const onPlay = () => { if (context.state === 'suspended') void context.resume() }
      element.addEventListener('seeked', onSeeked)
      element.addEventListener('play', onPlay)
      if (context.state === 'suspended') void context.resume()
      listening = {
        element,
        stop: () => {
          element.removeEventListener('seeked', onSeeked)
          element.removeEventListener('play', onPlay)
          stream.removeEventListener?.('addtrack', connectAudio)
          try { source?.disconnect(); processor.disconnect(); mute.disconnect() } catch {}
          void context.close().catch(() => {})
          // Firefox: the element plays its own audio again once nothing captures it.
          for (const track of stream.getTracks()) track.stop()
        }
      }
      send({ type: 'listening', rate: AUDIO_RATE })
    }
    function stopListening({ keepWanted = false } = {}) {
      listening?.stop()
      listening = null
      if (!keepWanted) wantListening = false
    }

    function stop() {
      if (stopped) return
      stopped = true
      stopListening()
      cancelAnimationFrame(frame)
      document.removeEventListener('fullscreenchange', onFullscreen)
      removeEventListener('keydown', onKey, true)
      if (fastForwarding && video) video.playbackRate = options.rate
      host.remove()
      try { KelmaSceneBuffer?.stop() } catch {}
      try { port.disconnect() } catch {}
      if (stopCurrent === stop) stopCurrent = undefined
    }
    stopCurrent = stop
    port.onDisconnect.addListener(stop)

    function place() {
      const full = document.fullscreenElement
      if (!visible || hiddenByKey || !video || (index < 0 && !shownPartial) || full === video || (full && !full.contains(video))) { box.hidden = true; return }
      // Only while paused, when the learner wants that.
      if (options.show === 'paused' && !video.paused) { box.hidden = true; return }
      const rect = pictureRect(video)
      box.hidden = rect.width < 80 || rect.height < 60 || rect.bottom <= 0 || rect.top >= innerHeight
      if (box.hidden) return
      const parent = full || document.documentElement
      if (host.parentNode !== parent) parent.append(host)
      box.style.setProperty('--size', `${Math.round(Math.max(14, Math.min(34, rect.height * 0.045)) * options.size)}px`)
      box.style.maxWidth = `${Math.round(rect.width * 0.94)}px`
      const { width, height } = box.getBoundingClientRect()
      const bottom = Math.min(rect.bottom, video.getBoundingClientRect().bottom - 52)
      const center = rect.left + rect.width * (position?.x ?? 0.5)
      const top = position ? rect.top + rect.height * position.y
        : options.place === 'top' ? rect.top + Math.max(rect.height * 0.06, 12) : bottom - Math.max(rect.height * 0.08, 16) - height
      box.style.left = `${Math.round(Math.max(rect.left, Math.min(center - width / 2, rect.right - width)))}px`
      box.style.top = `${Math.round(Math.max(rect.top, Math.min(top, rect.bottom - height)))}px`
      placePop(rect)
    }

    // ---- Fullscreen: the inspector inside the page ----
    const STATE_NAMES = [['new', 'New', '#9c968a'], ['learning', 'Learning', '#52b881'], ['young', 'Young', '#84deb0'], ['mature', 'Mature', '#6fd39b'], ['ignore', 'Ignore', '#8c9097']]
    const SPEAKER = 'M19.114 5.636a9 9 0 0 1 0 12.728M16.463 8.288a5.25 5.25 0 0 1 0 7.424M6.75 8.25l4.72-4.72a.75.75 0 0 1 1.28.53v15.88a.75.75 0 0 1-1.28.53l-4.72-4.72H4.51c-.88 0-1.704-.507-1.938-1.354A9.009 9.009 0 0 1 2.25 12c0-.83.112-1.633.322-2.396C2.806 8.756 3.63 8.25 4.51 8.25H6.75Z'
    const CLOSE = 'M6 18 18 6M6 6l12 12'
    // An outline icon (heroicons) from its path.
    function icon(path) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      for (const [name, value] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(name, value)
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      line.setAttribute('d', path)
      svg.append(line)
      return svg
    }
    const isFullscreen = () => Boolean(document.fullscreenElement && video && document.fullscreenElement !== video && document.fullscreenElement.contains(video))
    const act = (action, value) => send({ type: 'inspector-do', action, value })

    function renderPop() {
      const view = inspected
      pop.hidden = !(popOpen && view && isFullscreen())
      if (pop.hidden) return
      const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node }
      const head = el('div', 'pop-head')
      const title = el('div')
      const word = el('div', 'pop-word', view.text)
      word.dir = 'auto'
      title.append(word)
      if (view.romanized) title.append(el('div', 'pop-roman', view.romanized))
      head.append(title)
      if (view.speak) {
        const speak = el('button', 'pop-icon')
        speak.type = 'button'
        speak.setAttribute('aria-label', 'Play pronunciation')
        speak.append(icon(SPEAKER))
        speak.addEventListener('click', () => act('speak'))
        head.append(speak)
      } else head.append(el('span'))
      const close = el('button', 'pop-icon')
      close.type = 'button'
      close.setAttribute('aria-label', 'Close')
      close.append(icon(CLOSE))
      close.addEventListener('click', () => { popOpen = false; renderPop() })
      head.append(close)
      const chips = el('div', 'pop-chips')
      for (const text of view.suggestions || []) {
        const chip = el('button', 'pop-chip', text)
        chip.type = 'button'
        chip.setAttribute('aria-pressed', String(text === view.meaning))
        chip.addEventListener('click', () => act('meaning', text))
        chips.append(chip)
      }
      if (view.meaning && !(view.suggestions || []).includes(view.meaning)) {
        const own = el('button', 'pop-chip', view.meaning)
        own.type = 'button'
        own.setAttribute('aria-pressed', 'true')
        chips.prepend(own)
      }
      if (!chips.childElementCount && view.note) chips.append(el('span', 'pop-note', view.note))
      const states = el('div', 'pop-states')
      states.setAttribute('role', 'radiogroup')
      states.setAttribute('aria-label', 'How well you know it')
      for (const [value, label, color] of STATE_NAMES) {
        const button = el('button', 'pop-state', label)
        button.type = 'button'
        button.setAttribute('role', 'radio')
        button.setAttribute('aria-checked', String(view.state === value))
        button.style.setProperty('--c', color)
        button.addEventListener('click', () => act('state', view.state === value ? null : value))
        states.append(button)
      }
      const make = el('button', 'pop-make', 'Make card')
      make.type = 'button'
      make.addEventListener('click', () => act('make-card'))
      const nodes = [head, chips, states, make]
      const note = view.error || view.status
      if (note) nodes.push(el('p', `pop-status${view.error ? ' error' : ''}`, note))
      pop.replaceChildren(...nodes)
      placePop()
    }

    function placePop(rect = video ? pictureRect(video) : null) {
      if (pop.hidden || !rect) return
      const lineBox = box.hidden ? null : box.getBoundingClientRect()
      const { width, height } = pop.getBoundingClientRect()
      const center = lineBox ? lineBox.left + lineBox.width / 2 : rect.left + rect.width / 2
      const above = (lineBox ? lineBox.top : rect.bottom - 80) - height - 14
      pop.style.left = `${Math.round(Math.max(rect.left + 8, Math.min(center - width / 2, rect.right - width - 8)))}px`
      pop.style.top = `${Math.round(Math.max(rect.top + 8, above))}px`
    }
    for (const type of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'click', 'dblclick', 'keydown', 'keyup', 'wheel']) {
      pop.addEventListener(type, event => {
        event.stopPropagation()
        if (type === 'keydown' && event.key === 'Escape') { popOpen = false; renderPop() }
      })
    }
    const onFullscreen = () => { if (!document.fullscreenElement) popOpen = false; renderPop() }
    document.addEventListener('fullscreenchange', onFullscreen)

    function paintStates() {
      for (const node of line.querySelectorAll('.w')) {
        node.classList.remove('s-new', 's-learning', 's-young', 's-mature', 's-ignore')
        const i = Number(node.dataset.i)
        const run = (phrases[index] || []).find(([first, last]) => i >= first && i <= last)
        const state = run ? run[2] : states[node.dataset.key]
        if (state) node.classList.add(`s-${state}`)
        node.classList.toggle('ph', Boolean(run))
        node.classList.toggle('nl', !state && lemmas.has(node.dataset.key))
        setTitle(node)
      }
    }

    // On hover: the script of a romanized word, and what the purple dot means.
    function setTitle(word) {
      const parts = []
      if (roman.mode === 'romanized' && roman.map[word.dataset.key]) parts.push(word.dataset.text)
      if (word.classList.contains('nl')) parts.push(NEW_LEMMA_TITLE)
      word.title = parts.join(' · ')
    }

    // A word as the learner reads it: its script, its romanization under it, or
    // the romanization instead (the script then shows on hover).
    // The word itself, with its reading aid when there is one.
    function scriptOf(text) {
      const parts = options.readingAids ? readings[text] : null
      if (!Array.isArray(parts) || !parts.length) return [document.createTextNode(text)]
      return parts.map(part => {
        const value = String(part?.t || '')
        if (part?.r) {
          const ruby = document.createElement('ruby')
          const rt = document.createElement('rt')
          rt.textContent = String(part.r)
          ruby.append(value, rt)
          return ruby
        }
        if (part?.tone >= 1 && part.tone <= 5) {
          const span = document.createElement('span')
          span.className = `t${part.tone}`
          span.textContent = value
          return span
        }
        return document.createTextNode(value)
      })
    }

    function decorate(word) {
      const text = word.dataset.text
      const latin = roman.mode === 'off' ? '' : matchCase(text, roman.map[word.dataset.key] || '')
      word.classList.toggle('r', roman.mode === 'both')
      if (roman.mode === 'both') {
        const original = document.createElement('span')
        original.append(...scriptOf(text))
        const under = document.createElement('span')
        under.className = 'rt'
        under.textContent = latin || '\u00a0' // keeps the line's height while it loads
        word.replaceChildren(original, under)
      } else {
        if (roman.mode === 'romanized' && latin) word.textContent = latin
        else word.replaceChildren(...scriptOf(text))
      }
      setTitle(word)
    }

    function paintTranslation() {
      line.querySelector('.tr')?.remove()
      const text = options.translation && index >= 0 ? String(translations[index] || '').trim() : ''
      if (!text) return
      const row = document.createElement('span')
      row.className = 'tr'
      row.dir = 'auto'
      row.textContent = text
      line.append(row)
    }

    function paintRoman() {
      line.classList.toggle('both', roman.mode === 'both')
      // Right-to-left scripts read in their own order; a romanized line reads left to right.
      line.dir = roman.mode === 'romanized' ? 'ltr' : 'auto'
      for (const word of line.querySelectorAll('.w')) decorate(word)
    }

    function render(i, heard = '') {
      // A new line: its repeats, and auto-pause as it begins (when it began by playing).
      if (i >= 0 && i !== repeatFor) { repeatFor = i; repeatsLeft = options.repeat }
      if (i >= 0 && i !== index && options.autoPause && options.pauseAt !== 'end' && pausedAtStart !== i && video && !video.paused && now() - cues[i].start < 0.3) {
        pausedAtStart = i
        video.pause()
      }
      index = i
      shownPartial = i < 0 ? heard : ''
      lastTapped = null
      selecting = null
      const text = cues[i]?.text || shownPartial
      const nodes = []
      let cursor = 0
      let wordIndex = 0
      // Spaces stay text; other characters between words become spans.
      const between = value => {
        for (const piece of value.split(/(\s+)/)) {
          if (!piece) continue
          if (/^\s+$/.test(piece)) { nodes.push(document.createTextNode(piece)); continue }
          const mark = document.createElement('span')
          mark.className = 'p'
          mark.textContent = piece
          nodes.push(mark)
        }
      }
      const addWord = (value, at) => {
        const word = document.createElement('span')
        word.className = 'w'
        word.tabIndex = 0
        word.setAttribute('role', 'button')
        word.dataset.i = String(wordIndex++)
        word.dataset.start = String(at)
        word.dataset.end = String(at + value.length)
        word.dataset.text = value
        word.dataset.key = keyOf(value)
        nodes.push(word)
      }
      const split = Array.isArray(splits[text]) ? splits[text] : null
      if (split) {
        // The words the word list found in the line (the Kelma lexicon's).
        for (const part of split) {
          if (part.word) addWord(String(part.text), cursor)
          else between(String(part.text))
          cursor += String(part.text).length
        }
      }
      for (const match of split ? [] : text.matchAll(WORD)) {
        if (match.index > cursor) between(text.slice(cursor, match.index))
        if (segmenter && UNSPACED_SCRIPT.test(match[0])) {
          for (const piece of segmenter.segment(match[0])) {
            if (piece.isWordLike !== false && /[\p{L}\p{N}]/u.test(piece.segment)) addWord(piece.segment, match.index + piece.index)
            else between(piece.segment)
          }
        } else {
          addWord(match[0], match.index)
        }
        cursor = match.index + match[0].length
      }
      if (cursor < text.length) between(text.slice(cursor))
      line.replaceChildren(...nodes)
      paintRoman()
      paintStates()
      paintTranslation()
      send({ type: 'cue', index })
    }

    const NOTICES = {
      autoPause: on => (on ? 'Pausing at each line' : 'Auto-pause off'),
      condensed: on => (on ? 'Skipping the parts without subtitles' : 'Condensed playback off'),
      fastForward: on => (on ? 'Speeding through the parts without subtitles' : 'Fast-forward off'),
      repeat: n => (n ? (n === Infinity ? 'Repeating each line until you move on' : `Repeating each line ${n === 1 ? 'once' : `${n} times`}`) : 'Repeat off')
    }
    function setOptions(next = {}) {
      const before = options
      const rate = Number(next.rate)
      const repeat = next.repeat === 'always' ? Infinity : Math.max(0, Math.min(9, Number(next.repeat) || 0))
      options = {
        autoPause: next.autoPause === true,
        pauseAt: ['start', 'end', 'both'].includes(next.pauseAt) ? next.pauseAt : 'end',
        pauseOnTap: next.pauseOnTap !== false,
        rate: Number.isFinite(rate) && rate >= 0.25 && rate <= 4 ? rate : 1,
        offset: Number.isFinite(Number(next.offset)) ? Math.max(-30, Math.min(30, Number(next.offset))) : 0,
        translation: next.translation === true,
        readingAids: next.readingAids === true,
        condensed: next.condensed === true,
        fastForward: next.fastForward === true,
        repeat,
        show: next.show === 'paused' ? 'paused' : 'always',
        blur: next.blur === true,
        size: Math.max(0.6, Math.min(2, Number(next.size) || 1)),
        background: Math.max(0, Math.min(1, Number.isFinite(Number(next.background)) ? Number(next.background) : 0.74)),
        place: next.place === 'top' ? 'top' : 'bottom',
        shortcuts: next.shortcuts !== false,
        hoverPause: next.hoverPause === true
      }
      if (video && !fastForwarding && Math.abs(video.playbackRate - options.rate) > 0.001) video.playbackRate = options.rate
      box.style.setProperty('--bg', String(options.background))
      line.classList.toggle('blur', options.blur)
      // What a shortcut (or the panel) just changed, said on the video.
      if (!next.quiet) {
        for (const key of ['autoPause', 'condensed', 'fastForward', 'repeat']) if (before[key] !== options[key]) notify(NOTICES[key](options[key]))
        if (before.rate !== options.rate) notify(`${+options.rate.toFixed(2)}×`)
        if (before.offset !== options.offset) notify(options.offset === 0 ? 'Subtitles in sync' : `Subtitles ${Math.abs(options.offset).toFixed(1)} s ${options.offset > 0 ? 'later' : 'earlier'}`)
      }
      repeatsLeft = Math.min(repeatsLeft, options.repeat)
    }

    // A short notice over the line.
    const notice = document.createElement('div')
    notice.className = 'notice gone'
    notice.setAttribute('role', 'status')
    root.append(notice)
    let noticeTimer = 0
    function notify(text) {
      notice.textContent = text
      notice.classList.remove('gone')
      const rect = video ? pictureRect(video) : { left: 0, width: innerWidth, top: 0 }
      notice.style.left = `${Math.round(rect.left + rect.width / 2)}px`
      notice.style.top = `${Math.round(rect.top + 16)}px`
      notice.style.transform = 'translateX(-50%)'
      if (host.parentNode !== (document.fullscreenElement || document.documentElement)) (document.fullscreenElement || document.documentElement).append(host)
      clearTimeout(noticeTimer)
      noticeTimer = setTimeout(() => notice.classList.add('gone'), 1500)
    }

    // ---- The page's own player (page-player.js, in the page's world) ----
    // Netflix's player stops with an error when its video element is moved: it seeks itself.
    // (Max and Crunchyroll too: their players seek themselves, the element alone misleads them.)
    const NETFLIX = /(^|\.)(netflix\.com|max\.com|hbomax\.com|crunchyroll\.com)$/.test(location.hostname)
    let asked = 0
    function askPage(type, extra = {}) {
      const id = `k${++asked}`
      return new Promise(resolve => {
        const timer = setTimeout(() => { removeEventListener('message', answer); resolve(null) }, 1500)
        function answer(event) {
          if (event.source !== window || event.data?.kelma !== 'player-reply' || event.data.id !== id) return
          clearTimeout(timer)
          removeEventListener('message', answer)
          resolve(event.data)
        }
        addEventListener('message', answer)
        window.postMessage({ kelma: 'player', type, id, ...extra }, location.origin)
      })
    }
    // (Netflix, wherever it plays: the page's player says so.)
    let pageSeeks = NETFLIX
    void askPage('caps').then(reply => { if (reply?.seeks) pageSeeks = true })
    function moveTo(time) {
      if (!video) return
      if (pageSeeks) void askPage('seek', { time }).then(reply => { if (!reply?.ok && video) video.currentTime = time })
      else video.currentTime = time
    }
    async function sendAudioTracks() {
      const reply = await askPage('audio-tracks')
      send({ type: 'audio-tracks', tracks: Array.isArray(reply?.tracks) ? reply.tracks.slice(0, 30) : [] })
    }

    // ---- Moving through the lines (the subtitles' own times; the video is offset later) ----
    const seekVideo = time => { if (video && Number.isFinite(time)) { autoPausedAt = -1; moveTo(Math.max(0, time + options.offset)) } }
    const now = () => (video ? video.currentTime - options.offset : 0)
    // The first line starting after a time, else -1.
    function nextCue(at) {
      let lo = 0
      let hi = cues.length
      while (lo < hi) { const mid = (lo + hi) >>> 1; if (cues[mid].start <= at) lo = mid + 1; else hi = mid }
      return lo < cues.length ? lo : -1
    }
    // The last line starting at or before a time, else -1.
    const previousCue = at => { const next = nextCue(at); return (next === -1 ? cues.length : next) - 1 }
    function jumpLine(step) {
      const at = now()
      let target
      if (step < 0) target = index >= 0 && at - cues[index].start > 0.6 ? index : Math.max(0, (index >= 0 ? index : previousCue(at) + 1) - 1)
      else target = index >= 0 ? index + 1 : nextCue(at)
      if (!cues[target]) return
      repeatFor = -1
      seekVideo(cues[target].start)
    }
    function replayLine() {
      const target = index >= 0 ? index : previousCue(now())
      if (!cues[target]) return
      repeatFor = -1
      seekVideo(cues[target].start)
      void video?.play()?.catch?.(() => {})
    }
    // Timing: the previous (or next) line made to start now.
    function alignLine(step) {
      const at = now()
      const target = step < 0 ? previousCue(at) : nextCue(at)
      if (!cues[target] || !video) return
      send({ type: 'shortcut', action: 'offset', value: Math.round((video.currentTime - cues[target].start) * 100) / 100 })
    }

    // ---- Keyboard shortcuts (as asbplayer's; Ctrl, or Option on a Mac, for timing and speed) ----
    function onKey(event) {
      if (!options.shortcuts || stopped || !video || !cues.length) return
      const target = event.composedPath()[0]
      if (target?.isContentEditable || /^(input|textarea|select)$/i.test(target?.tagName || '') || event.metaKey) return
      const mod = event.ctrlKey || event.altKey
      const key = event.key
      let handled = true
      // A word pointed at: 1–5 its state (New, Learning, Young, Mature, Ignore), 0 none.
      const pointed = hovered?.isConnected && box.matches(':hover') ? hovered : null
      if (pointed && !mod && !event.shiftKey && /^Digit[0-5]$/.test(event.code)) {
        const state = [null, 'new', 'learning', 'young', 'mature', 'ignore'][Number(event.code.slice(5))]
        send({ type: 'mark', index, text: pointed.textContent, state })
        notify(state ? `“${pointed.textContent}”: ${state[0].toUpperCase()}${state.slice(1)}` : `“${pointed.textContent}”: no state`)
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      if (!mod && !event.shiftKey) {
        if (key === 'ArrowLeft') jumpLine(-1)
        else if (key === 'ArrowRight') jumpLine(1)
        else if (key === 'ArrowUp') replayLine()
        else if (key === 'ArrowDown') { hiddenByKey = !hiddenByKey; place(); notify(hiddenByKey ? 'Subtitles hidden (↓ to show)' : 'Subtitles shown') }
        else if (event.code === 'KeyA') { seekVideo(now() - 3) }
        else if (event.code === 'KeyD') { seekVideo(now() + 3) }
        else handled = false
      } else if (!mod && event.shiftKey) {
        const action = { KeyP: 'auto-pause', KeyO: 'condensed', KeyF: 'fast-forward', KeyR: 'repeat', KeyT: 'translation' }[event.code]
        if (action) send({ type: 'shortcut', action })
        else if (event.code === 'KeyC') copyLine()
        else handled = false
      } else if (mod && event.shiftKey) {
        // Steps, not values: quick presses add up before the panel answers.
        if (key === 'ArrowLeft') send({ type: 'shortcut', action: 'offset-by', value: -0.1 })
        else if (key === 'ArrowRight') send({ type: 'shortcut', action: 'offset-by', value: 0.1 })
        else if (key === 'ArrowDown') send({ type: 'shortcut', action: 'offset', value: 0 })
        else if (event.code === 'BracketRight') send({ type: 'shortcut', action: 'rate-by', value: 0.1 })
        else if (event.code === 'BracketLeft') send({ type: 'shortcut', action: 'rate-by', value: -0.1 })
        else if (event.code === 'KeyX') mineLine()
        else if (event.code === 'KeyU') updateLast()
        else handled = false
      } else if (mod) {
        if (key === 'ArrowLeft') alignLine(-1)
        else if (key === 'ArrowRight') alignLine(1)
        else handled = false
      } else handled = false
      if (!handled) return
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    addEventListener('keydown', onKey, true)

    // The line on screen (or the last one), copied.
    function copyLine() {
      const target = index >= 0 ? index : previousCue(now())
      if (!cues[target]) return
      void navigator.clipboard.writeText(cues[target].text).then(() => notify('Line copied'), () => {
        // (A page without the clipboard permission: the panel copies it.)
        send({ type: 'copy', index: target })
      })
    }

    // Update last card (KelmaConnect): the line on screen (or the last one) on the card added last.
    function updateLast() {
      const target = index >= 0 ? index : previousCue(now())
      if (!cues[target]) return
      send({ type: 'update-last', index: target })
      notify('Putting this line on the card added last')
    }

    // A card from the line on screen (or the last one).
    function mineLine() {
      const target = index >= 0 ? index : previousCue(now())
      if (!cues[target]) return
      send({ type: 'mine', index: target })
      notify('Making a card from this line')
    }

    function report() {
      const state = video ? `${video.paused}|${Math.round(video.currentTime)}|${Boolean(video.mediaKeys)}` : 'none'
      if (state === lastState) return
      lastState = state
      send({ type: 'player', found: Boolean(video), paused: video ? video.paused : true, time: video?.currentTime || 0, drm: Boolean(video?.mediaKeys) })
    }

    // When each moment played (wall clock, media time, rate; 0 while paused): a
    // copy-protected video's line is then cut out of the tab's recorded sound.
    const timeline = []
    let lastSample = 0
    function sample(force = false) {
      if (!video) return
      const now = Date.now()
      if (!force && now - lastSample < 200) return
      lastSample = now
      timeline.push([now, video.currentTime, video.paused || video.seeking ? 0 : video.playbackRate])
      if (timeline.length > 1000) timeline.splice(0, timeline.length - 1000)
    }

    // The page's main video (it can change), followed by the scene buffer.
    function ensureVideo() {
      const next = video?.isConnected && !video.paused ? video : pickVideo() || (video?.isConnected ? video : null)
      if (next !== video) {
        video = next
        if (video && options.rate !== 1) video.playbackRate = options.rate
        // Keep what plays (and what the player downloads) for a card's scene.
        if (video) try { KelmaSceneBuffer?.start(video) } catch {}
      }
      return video
    }

    function follow(time) {
      if (stopped) return
      if (time - lastVideoCheck >= 500 || (video && !video.isConnected)) {
        if (pageKey() !== originalPage) { stop(); return }
        lastVideoCheck = time
        ensureVideo()
        // Another video took over (or the first one appeared): listen to it.
        if (wantListening && video && listening?.element !== video) startListening()
        report()
      }
      sample()
      const at = video ? video.currentTime - options.offset : 0
      const cue = cues[index]
      if (video && !video.paused && cue && at >= cue.end - 0.08) {
        // Repeat: the line again, as many times as asked; then auto-pause, if on.
        if (repeatFor === index && repeatsLeft > 0 && at >= cue.end - 0.06) {
          repeatsLeft--
          seekVideo(cue.start)
        } else if (options.autoPause && options.pauseAt !== 'start' && autoPausedAt !== index) {
          // Auto-pause: the video stops as the line ends (once; replaying it stops again).
          autoPausedAt = index
          video.pause()
        }
      }
      if (autoPausedAt >= 0 && cues[autoPausedAt] && at < cues[autoPausedAt].end - 0.3) autoPausedAt = -1
      const current = video ? cueAt(cues, prefixEnd, at) : -1
      // Between lines: condensed playback skips to the next one, fast-forward speeds through.
      if (video && !video.paused && current === -1 && !partial) {
        const next = nextCue(at)
        const gap = next >= 0 ? cues[next].start - at : Infinity
        if (options.condensed && next >= 0 && gap >= 1.2) seekVideo(cues[next].start - 0.12)
        else if (options.fastForward && gap >= 0.4 && !fastForwarding) { fastForwarding = true; video.playbackRate = 2.5 }
        else if (fastForwarding && gap < 0.4) { fastForwarding = false; video.playbackRate = options.rate }
      } else if (fastForwarding && video) {
        fastForwarding = false
        video.playbackRate = options.rate
      }
      // Live subtitles: between finished lines, the one still being heard.
      const heard = current === -1 && partial && at >= partial.start - 0.3 ? partial.text : ''
      if ((current !== index && !(video?.paused && autoPausedAt === index && current === -1)) || heard !== shownPartial) render(current, heard)
      place()
      if (!stopped) frame = requestAnimationFrame(follow)
    }

    function mark(lo, hi, className) {
      for (const node of line.querySelectorAll('.w')) {
        const i = Number(node.dataset.i)
        node.classList.toggle(className, i >= lo && i <= hi)
      }
    }

    function select(a, b) {
      if (!cues[index]) return
      // A tap on one of the learner's phrases is the phrase.
      const run = a === b ? (phrases[index] || []).find(([first, last]) => a >= first && a <= last) : null
      const lo = run ? run[0] : Math.min(a, b)
      const hi = run ? run[1] : Math.max(a, b)
      const start = line.querySelector(`[data-i="${lo}"]`)
      const end = line.querySelector(`[data-i="${hi}"]`)
      if (!start || !end) return
      if (lo === hi) lastTapped = lo
      mark(-1, -1, 'sel')
      mark(lo, hi, 'on')
      if (options.pauseOnTap) video?.pause()
      if (isFullscreen()) popOpen = true
      send({ type: 'select', index, text: cues[index].text.slice(Number(start.dataset.start), Number(end.dataset.end)) })
    }

    // The word pointed at (for the number keys).
    let hovered = null
    line.addEventListener('pointerover', event => { hovered = event.target.closest?.('.w') || hovered })
    line.addEventListener('pointerleave', () => { hovered = null })

    // Pause while pointing at the line, play on as the pointer leaves (unless a word was looked up).
    box.addEventListener('pointerenter', event => {
      if (!options.hoverPause || event.pointerType === 'touch' || !video || video.paused) return
      hoverPaused = true
      video.pause()
    })
    box.addEventListener('pointerleave', () => {
      if (!hoverPaused) return
      hoverPaused = false
      if (video?.paused && !popOpen && !line.querySelector('.w.on')) void video.play()?.catch?.(() => {})
    })
    line.addEventListener('pointerdown', event => {
      const word = event.target.closest('.w')
      if (!word || event.button !== 0) return
      event.preventDefault()
      const i = Number(word.dataset.i)
      selecting = { id: event.pointerId, start: event.shiftKey ? (lastTapped ?? i) : i, end: i }
      line.setPointerCapture(event.pointerId)
      mark(Math.min(selecting.start, i), Math.max(selecting.start, i), 'sel')
      if (options.pauseOnTap) video?.pause()
    })
    line.addEventListener('pointermove', event => {
      if (selecting?.id !== event.pointerId) return
      const word = root.elementFromPoint(event.clientX, event.clientY)?.closest('.w')
      if (!word || !line.contains(word)) return
      selecting.end = Number(word.dataset.i)
      mark(Math.min(selecting.start, selecting.end), Math.max(selecting.start, selecting.end), 'sel')
    })
    line.addEventListener('pointerup', event => {
      if (selecting?.id !== event.pointerId) return
      const { start, end } = selecting
      selecting = null
      select(start, end)
    })
    line.addEventListener('pointercancel', () => { selecting = null; mark(-1, -1, 'sel') })
    line.addEventListener('keydown', event => {
      if (!event.target.matches('.w') || !['Enter', ' '].includes(event.key)) return
      event.preventDefault()
      event.stopPropagation()
      const i = Number(event.target.dataset.i)
      select(event.shiftKey ? (lastTapped ?? i) : i, i)
    })

    grip.addEventListener('pointerdown', event => {
      if (event.button !== 0) return
      event.preventDefault()
      const rect = box.getBoundingClientRect()
      dragging = { id: event.pointerId, dx: event.clientX - rect.left, dy: event.clientY - rect.top }
      grip.setPointerCapture(event.pointerId)
      box.classList.add('moving')
    })
    grip.addEventListener('pointermove', event => {
      if (dragging?.id !== event.pointerId || !video) return
      const rect = pictureRect(video)
      if (!rect.width || !rect.height) return
      const clamp = n => Math.max(0, Math.min(1, n))
      position = {
        x: clamp((event.clientX - dragging.dx + box.getBoundingClientRect().width / 2 - rect.left) / rect.width),
        y: clamp((event.clientY - dragging.dy - rect.top) / rect.height)
      }
      place()
    })
    function endDrag(event) {
      if (dragging?.id !== event.pointerId) return
      dragging = null
      box.classList.remove('moving')
      send({ type: 'position', position })
    }
    grip.addEventListener('pointerup', endDrag)
    grip.addEventListener('pointercancel', endDrag)
    function resetPosition() { position = null; send({ type: 'position', position }); place() }
    grip.addEventListener('dblclick', resetPosition)
    grip.addEventListener('click', event => { if (event.detail === 0) resetPosition() })

    // Times from the panel are the subtitles' own: the video is offset seconds later.
    function seek(time) {
      if (!video || !Number.isFinite(time)) return
      autoPausedAt = -1
      moveTo(Math.max(0, time + options.offset))
    }
    function navigate(offset) {
      const target = index + offset
      if (!video || !cues[target]) return
      video.pause()
      seek(cues[target].start)
      send({ type: 'select', index: target, text: cues[target].text })
    }
    mine.addEventListener('click', () => mineLine())
    prev.addEventListener('click', () => navigate(-1))
    next.addEventListener('click', () => navigate(1))
    for (const event of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'click', 'dblclick']) {
      box.addEventListener(event, e => e.stopPropagation())
    }

    // A card's scene: the line's sound and picture from what the player has
    // downloaded or what has played, and a picture of this moment. Nothing replays.
    async function scene({ id, start, end, tap }) {
      let result
      if (!video) result = { error: 'No video on the page.' }
      else if (video.mediaKeys) {
        // What the panel needs to take it from the tab instead: when the line played, and where the picture is.
        sample(true)
        const rect = pictureRect(video)
        result = {
          skipped: 'protected',
          timeline: timeline.slice(),
          rect: window.top === window ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height, scale: devicePixelRatio } : null
        }
      }
      else if (video.closest?.('.ad-showing, .ad-interrupting')) result = { skipped: 'ad' }
      else {
        result = await KelmaSceneBuffer.takeLine(Number(start) + options.offset, Number(end) + options.offset, { tap: tap !== false }).catch(() => null)
        if (!result) result = { image: KelmaSceneBuffer.picture(), missing: 'the line could not be read' }
      }
      send({ type: 'scene', id, result })
    }

    port.onMessage.addListener(message => {
      if (message?.type === 'audio-tracks') { void sendAudioTracks(); return }
      if (message?.type === 'set-audio-track' && typeof message.track === 'string') {
        void askPage('set-audio-track', { track: message.track }).then(() => new Promise(resolve => setTimeout(resolve, 600))).then(sendAudioTracks)
        return
      }
      // (Animation frames don't run in a hidden tab: commands find the video themselves.)
      if (['seek', 'pause', 'play', 'scene'].includes(message?.type)) ensureVideo()
      if (message?.type === 'track' && Array.isArray(message.cues)) {
        cues = message.cues
        position = message.position
        states = message.states || {}
        lemmas = new Set(Array.isArray(message.lemmas) ? message.lemmas : [])
        phrases = message.phrases || {}
        splits = message.splits && typeof message.splits === 'object' ? message.splits : {}
        try { segmenter = message.lang && Intl.Segmenter ? new Intl.Segmenter(message.lang, { granularity: 'word' }) : null } catch { segmenter = null }
        roman = { mode: message.roman?.mode || 'off', map: { ...message.roman?.map } }
        translations = { ...message.translations }
        readings = { ...message.readings }
        setOptions({ ...message.options, quiet: true })
        let end = -Infinity
        prefixEnd = cues.map(cue => (end = Math.max(end, cue.end)))
        render(-1)
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(follow)
      } else if (message?.type === 'states') {
        states = message.states || {}
        lemmas = new Set(Array.isArray(message.lemmas) ? message.lemmas : [])
        phrases = message.phrases || {}
        paintStates()
      } else if (message?.type === 'listen') {
        if (message.on) startListening()
        else stopListening()
      } else if (message?.type === 'append' && Array.isArray(message.cues)) {
        // Live subtitles: finished lines.
        cues = [...cues, ...message.cues].sort((a, b) => a.start - b.start)
        let end = -Infinity
        prefixEnd = cues.map(cue => (end = Math.max(end, cue.end)))
        partial = null
        render(-1)
      } else if (message?.type === 'partial') {
        partial = message.cue && Number.isFinite(message.cue.start) ? message.cue : null
      } else if (message?.type === 'inspector') {
        inspected = message.view || null
        renderPop()
      } else if (message?.type === 'options') {
        setOptions(message.options)
        render(index)
      } else if (message?.type === 'readings') {
        Object.assign(readings, message.map)
        paintRoman()
        place()
      } else if (message?.type === 'translations') {
        Object.assign(translations, message.map)
        paintTranslation()
        place()
      } else if (message?.type === 'roman') {
        if (typeof message.mode === 'string') roman.mode = message.mode
        if (message.map) Object.assign(roman.map, message.map)
        paintRoman()
        place()
      } else if (message?.type === 'visible') {
        visible = message.visible !== false
        place()
      } else if (message?.type === 'seek') {
        seek(Number(message.time))
        if (message.play) video?.play()?.catch?.(() => {})
      } else if (message?.type === 'pause') {
        video?.pause()
      } else if (message?.type === 'play') {
        video?.play()?.catch?.(() => {})
      } else if (message?.type === 'scene' && typeof message.id === 'string') {
        void scene(message)
      }
    })
    send({ type: 'ready' })
  })
})()
