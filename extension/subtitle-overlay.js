// Subtitle presentation and pointer behavior adapted from Kelma Media Helper's player.js.
// Runs only in the isolated world of a tab the learner explicitly activates.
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
    .w.sel, .w.on { background: rgba(34, 211, 238, 0.45); }
    .nav { all: unset; pointer-events: auto; cursor: pointer; width: 1.5em; height: 1.5em; border-radius: 999px; background: rgba(0, 0, 0, 0.55); color: #fff;
      display: grid; place-items: center; font-size: 0.8em; opacity: 0; transition: opacity .15s; }
    .nav, .grip { flex: none; }
    .box:hover .nav { opacity: 1; }
    .nav:focus-visible, .grip:focus-visible, .w:focus-visible { opacity: 1; outline: 2px solid #22d3ee; }
    @media (hover: none) { .grip, .nav { opacity: 0.85; } }
    [hidden] { display: none !important; }`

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
    let frame
    let lastVideoCheck = -Infinity
    let videoFound
    let stopped = false
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })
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
      try { port.disconnect() } catch {}
      if (stopCurrent === stop) {
        stopCurrent = undefined
        delete globalThis.__lleVideoForOverlay
      }
    }
    stopCurrent = stop
    globalThis.__lleVideoForOverlay = () => video?.isConnected ? video : null
    port.onDisconnect.addListener(stop)

    function place() {
      const full = document.fullscreenElement
      if (!video || index < 0 || full === video || (full && !full.contains(video))) { box.hidden = true; return }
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

    function render(i) {
      index = i
      lastTapped = null
      selecting = null
      const nodes = []
      let wordIndex = 0
      for (const { segment, isWordLike, index: offset } of segmenter.segment(cues[i]?.text || '')) {
        if (!isWordLike) { nodes.push(document.createTextNode(segment)); continue }
        const word = document.createElement('span')
        word.className = 'w'
        word.tabIndex = 0
        word.setAttribute('role', 'button')
        word.dataset.i = String(wordIndex++)
        word.dataset.start = String(offset)
        word.dataset.end = String(offset + segment.length)
        word.textContent = segment
        nodes.push(word)
      }
      line.replaceChildren(...nodes)
      send({ type: 'cue', index })
    }

    function follow(time) {
      if (stopped) return
      if (time - lastVideoCheck >= 500 || (video && !video.isConnected)) {
        if (pageKey() !== originalPage) { stop(); return }
        lastVideoCheck = time
        video = pickVideo()
        if (Boolean(video) !== videoFound) {
          videoFound = Boolean(video)
          send({ type: 'player', found: videoFound })
        }
      }
      const current = video ? cueAt(cues, prefixEnd, video.currentTime) : -1
      if (current !== index) render(current)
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
      video?.pause()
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
      video?.pause()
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

    function navigate(offset) {
      const target = index + offset
      if (!video || !cues[target]) return
      video.pause()
      video.currentTime = cues[target].start
      send({ type: 'select', index: target, text: cues[target].text })
    }
    prev.addEventListener('click', () => navigate(-1))
    next.addEventListener('click', () => navigate(1))
    for (const event of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'click', 'dblclick']) {
      box.addEventListener(event, e => e.stopPropagation())
    }

    port.onMessage.addListener(message => {
      if (message?.type !== 'track' || !Array.isArray(message.cues)) return
      cues = message.cues
      position = message.position
      let end = -Infinity
      prefixEnd = cues.map(cue => (end = Math.max(end, cue.end)))
      render(-1)
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(follow)
    })
    send({ type: 'ready' })
  })
})()
