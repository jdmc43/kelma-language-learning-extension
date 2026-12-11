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
      background: rgba(0, 0, 0, 0.74); border-radius: 10px; padding: 0.22em 0.55em; text-align: center; text-shadow: 0 1px 2px rgba(0,0,0,.6);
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
    /* The translation line (when the learner turned it on), under the line. */
    .tr { display: block; margin-top: 0.15em; font-size: 0.72em; font-weight: 500; opacity: 0.85; }
    /* Punctuation stays level with the words above their romanization. */
    .line.both .p { display: inline-flex; flex-direction: column; vertical-align: bottom; margin: 0.08em 0; }
    .line.both .p::after { content: '\\00a0'; font-size: 0.56em; }
    .s-new { background: rgba(37, 99, 235, 0.35); box-shadow: inset 0 -3px 0 rgba(96, 165, 250, 0.9); }
    .s-learning { background: rgba(249, 115, 22, 0.35); box-shadow: inset 0 -3px 0 rgba(251, 146, 60, 0.9); }
    .s-young { background: rgba(124, 58, 237, 0.32); box-shadow: inset 0 -3px 0 rgba(167, 139, 250, 0.9); }
    .s-mature { box-shadow: inset 0 -3px 0 rgba(52, 211, 153, 0.75); }
    .s-ignore { opacity: 0.6; }
    /* A word that would be a new lemma (its lemma isn't among the learner's words): a purple dot. */
    .w.nl { position: relative; }
    .w.nl::after { content: ''; position: absolute; left: 50%; top: 0; width: 0.26em; height: 0.26em; min-width: 4px; min-height: 4px;
      transform: translate(-50%, -55%); border-radius: 999px; background: #a855f7; box-shadow: 0 0 0 1px rgba(0,0,0,.45); pointer-events: none; }
    .w.sel, .w.on { background: rgba(34, 211, 238, 0.45); box-shadow: none; }
    .nav { all: unset; pointer-events: auto; cursor: pointer; width: 1.5em; height: 1.5em; border-radius: 999px; background: rgba(0, 0, 0, 0.55); color: #fff;
      display: grid; place-items: center; font-size: 0.8em; opacity: 0; transition: opacity .15s; }
    .nav, .grip { flex: none; }
    .box:hover .nav { opacity: 1; }
    .nav:focus-visible, .grip:focus-visible, .w:focus-visible { opacity: 1; outline: 2px solid #22d3ee; }
    @media (hover: none) { .grip, .nav { opacity: 0.85; } }
    [hidden] { display: none !important; }`

  // The same words and keys as the panel (lib/words.js).
  const WORD = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’ʼ‐‑-][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu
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

  let stopCurrent
  api.runtime.onConnect.addListener(port => {
    if (port.name !== 'kelma-subtitle-overlay' || port.sender?.id !== api.runtime.id) return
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
    const prev = makeButton('nav', '‹', 'Previous line')
    const next = makeButton('nav', '›', 'Next line')
    const line = document.createElement('div')
    line.className = 'line'
    line.dir = 'auto'
    box.append(grip, prev, line, next)
    root.append(style, box)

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
    let segmenter = null // for a language written without spaces
    // Playback options: pause at each line's end, pause on a tap, speed, the
    // subtitles' timing (seconds later than the video), the translation line.
    let options = { autoPause: false, pauseOnTap: true, rate: 1, offset: 0, translation: false }
    let translations = {} // cue index -> its translation
    let autoPausedAt = -1 // the line auto-pause last stopped at
    let roman = { mode: 'off', map: {} } // romanization: 'off', 'both' (under each word) or 'romanized' (instead)
    let visible = true
    let frame
    let lastVideoCheck = -Infinity
    let lastState = ''
    let stopped = false
    const pageKey = () => location.pathname + (location.pathname === '/watch' && /(^|\.)youtube\.com$/.test(location.hostname)
      ? `?v=${new URLSearchParams(location.search).get('v') || ''}` : location.search)
    const originalPage = pageKey()

    const send = message => {
      try { port.postMessage(message) } catch { stop() }
    }
    function stop() {
      if (stopped) return
      stopped = true
      cancelAnimationFrame(frame)
      host.remove()
      try { KelmaSceneBuffer?.stop() } catch {}
      try { port.disconnect() } catch {}
      if (stopCurrent === stop) stopCurrent = undefined
    }
    stopCurrent = stop
    port.onDisconnect.addListener(stop)

    function place() {
      const full = document.fullscreenElement
      if (!visible || !video || index < 0 || full === video || (full && !full.contains(video))) { box.hidden = true; return }
      const rect = pictureRect(video)
      box.hidden = rect.width < 80 || rect.height < 60 || rect.bottom <= 0 || rect.top >= innerHeight
      if (box.hidden) return
      const parent = full || document.documentElement
      if (host.parentNode !== parent) parent.append(host)
      box.style.setProperty('--size', `${Math.round(Math.max(14, Math.min(34, rect.height * 0.045)))}px`)
      box.style.maxWidth = `${Math.round(rect.width * 0.94)}px`
      const { width, height } = box.getBoundingClientRect()
      const bottom = Math.min(rect.bottom, video.getBoundingClientRect().bottom - 52)
      const center = rect.left + rect.width * (position?.x ?? 0.5)
      const top = position ? rect.top + rect.height * position.y : bottom - Math.max(rect.height * 0.08, 16) - height
      box.style.left = `${Math.round(Math.max(rect.left, Math.min(center - width / 2, rect.right - width)))}px`
      box.style.top = `${Math.round(Math.max(rect.top, Math.min(top, rect.bottom - height)))}px`
    }

    function paintStates() {
      for (const node of line.querySelectorAll('.w')) {
        node.classList.remove('s-new', 's-learning', 's-young', 's-mature', 's-ignore')
        const state = states[node.dataset.key]
        if (state) node.classList.add(`s-${state}`)
        node.classList.toggle('nl', !state && lemmas.has(node.dataset.key))
        setTitle(node)
      }
    }

    // On hover: the script of a romanized word, and what the purple dot means.
    function setTitle(word) {
      const parts = []
      if (roman.mode === 'romanized' && word.textContent !== word.dataset.text) parts.push(word.dataset.text)
      if (word.classList.contains('nl')) parts.push(NEW_LEMMA_TITLE)
      word.title = parts.join(' · ')
    }

    // A word as the learner reads it: its script, its romanization under it, or
    // the romanization instead (the script then shows on hover).
    function decorate(word) {
      const text = word.dataset.text
      const latin = roman.mode === 'off' ? '' : matchCase(text, roman.map[word.dataset.key] || '')
      word.classList.toggle('r', roman.mode === 'both')
      if (roman.mode === 'both') {
        const original = document.createElement('span')
        original.textContent = text
        const under = document.createElement('span')
        under.className = 'rt'
        under.textContent = latin || '\u00a0' // keeps the line's height while it loads
        word.replaceChildren(original, under)
      } else {
        word.textContent = roman.mode === 'romanized' && latin ? latin : text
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

    function render(i) {
      index = i
      lastTapped = null
      selecting = null
      const text = cues[i]?.text || ''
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
      for (const match of text.matchAll(WORD)) {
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

    function setOptions(next = {}) {
      const rate = Number(next.rate)
      options = {
        autoPause: next.autoPause === true,
        pauseOnTap: next.pauseOnTap !== false,
        rate: Number.isFinite(rate) && rate >= 0.25 && rate <= 4 ? rate : 1,
        offset: Number.isFinite(Number(next.offset)) ? Math.max(-30, Math.min(30, Number(next.offset))) : 0,
        translation: next.translation === true
      }
      if (video && Math.abs(video.playbackRate - options.rate) > 0.001) video.playbackRate = options.rate
    }

    function report() {
      const state = video ? `${video.paused}|${Math.round(video.currentTime)}` : 'none'
      if (state === lastState) return
      lastState = state
      send({ type: 'player', found: Boolean(video), paused: video ? video.paused : true, time: video?.currentTime || 0 })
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
        report()
      }
      const at = video ? video.currentTime - options.offset : 0
      // Auto-pause: the video stops as the line ends (once; replaying it stops again).
      if (options.autoPause && video && !video.paused && cues[index] && autoPausedAt !== index && at >= cues[index].end - 0.08) {
        autoPausedAt = index
        video.pause()
      }
      if (autoPausedAt >= 0 && cues[autoPausedAt] && at < cues[autoPausedAt].end - 0.3) autoPausedAt = -1
      const current = video ? cueAt(cues, prefixEnd, at) : -1
      if (current !== index && !(video?.paused && autoPausedAt === index && current === -1)) render(current)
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
      const lo = Math.min(a, b)
      const hi = Math.max(a, b)
      const start = line.querySelector(`[data-i="${lo}"]`)
      const end = line.querySelector(`[data-i="${hi}"]`)
      if (!start || !end) return
      if (lo === hi) lastTapped = lo
      mark(-1, -1, 'sel')
      mark(lo, hi, 'on')
      if (options.pauseOnTap) video?.pause()
      send({ type: 'select', index, text: cues[index].text.slice(Number(start.dataset.start), Number(end.dataset.end)) })
    }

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
      video.currentTime = Math.max(0, time + options.offset)
    }
    function navigate(offset) {
      const target = index + offset
      if (!video || !cues[target]) return
      video.pause()
      seek(cues[target].start)
      send({ type: 'select', index: target, text: cues[target].text })
    }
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
      else if (video.mediaKeys) result = { skipped: 'protected' }
      else if (video.closest?.('.ad-showing, .ad-interrupting')) result = { skipped: 'ad' }
      else {
        result = await KelmaSceneBuffer.takeLine(Number(start) + options.offset, Number(end) + options.offset, { tap: tap !== false }).catch(() => null)
        if (!result) result = { image: KelmaSceneBuffer.picture(), missing: 'the line could not be read' }
      }
      send({ type: 'scene', id, result })
    }

    port.onMessage.addListener(message => {
      // (Animation frames don't run in a hidden tab: commands find the video themselves.)
      if (['seek', 'pause', 'play', 'scene'].includes(message?.type)) ensureVideo()
      if (message?.type === 'track' && Array.isArray(message.cues)) {
        cues = message.cues
        position = message.position
        states = message.states || {}
        lemmas = new Set(Array.isArray(message.lemmas) ? message.lemmas : [])
        try { segmenter = message.lang && Intl.Segmenter ? new Intl.Segmenter(message.lang, { granularity: 'word' }) : null } catch { segmenter = null }
        roman = { mode: message.roman?.mode || 'off', map: { ...message.roman?.map } }
        translations = { ...message.translations }
        setOptions(message.options)
        let end = -Infinity
        prefixEnd = cues.map(cue => (end = Math.max(end, cue.end)))
        render(-1)
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(follow)
      } else if (message?.type === 'states') {
        states = message.states || {}
        lemmas = new Set(Array.isArray(message.lemmas) ? message.lemmas : [])
        paintStates()
      } else if (message?.type === 'options') {
        setOptions(message.options)
        render(index)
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
