// Reading mode (as Kelma Media Helper's page overlay): the words of the web page
// itself are coloured by the learner's state, words that would be a new lemma
// are marked, and a tap (or a selected phrase) opens the word in the panel's
// inspector. Nothing in the page is rewritten: colours use the CSS Custom
// Highlight API over the page's own text, taps are read with caretPositionFromPoint.
// Injected on request by the panel, which connects to it ('kelma-page-words'):
// the page sends its words, the panel answers with their states.
;(() => {
  const api = globalThis.browser ?? globalThis.chrome
  if (globalThis.__lleReader) return
  globalThis.__lleReader = true

  // The same words as the subtitles (lib/words.js); languages written without
  // spaces are split by the browser.
  const WORD = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’ʼ‐‑\u200c-][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu
  const HAS_WORD = /[\p{L}\p{N}]/u
  const UNSPACED_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
  const MARKS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED\u0640]/g
  const keyOf = word => word.replace(MARKS, '').toLocaleLowerCase()
  const STATES = ['new', 'learning', 'young', 'mature', 'ignore', 'newlemma']
  const SKIP = 'script, style, noscript, template, textarea, input, select, option, code, pre, svg, math, kelma-reader-pill, kelma-subtitles, [contenteditable=""], [contenteditable="true"]'
  const MAX_WORDS = 60_000
  const ACTIVITY_EVERY_MS = 10_000
  const LINK_KEY = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl'
  const highlights = globalThis.CSS?.highlights && typeof globalThis.Highlight === 'function' ? CSS.highlights : null

  let port = null
  let states = {}
  let segmenter = null
  let style = null
  let pill = null
  let observer = null
  let paintTimer = 0
  const sentKeys = new Set()

  // The words of a text node: [start, end, text].
  function wordsOf(text) {
    const out = []
    for (const match of text.matchAll(WORD)) {
      if (segmenter && UNSPACED_SCRIPT.test(match[0])) {
        for (const piece of segmenter.segment(match[0])) {
          if (piece.isWordLike !== false && HAS_WORD.test(piece.segment)) out.push([match.index + piece.index, match.index + piece.index + piece.segment.length, piece.segment])
        }
      } else {
        out.push([match.index, match.index + match[0].length, match[0]])
      }
    }
    return out
  }

  function textNodes() {
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT, {
      acceptNode: node => (!node.nodeValue.trim() || node.parentElement?.closest(SKIP)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    })
    const nodes = []
    for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node)
    return nodes
  }

  function ensureStyle() {
    if (style) return
    style = document.createElement('style')
    style.dataset.kelma = 'reader'
    style.textContent = `
      ::highlight(kelma-new) { background-color: rgba(37, 99, 235, 0.2); text-decoration: underline 2px rgba(96, 165, 250, 0.95); text-underline-offset: 3px; }
      ::highlight(kelma-learning) { background-color: rgba(249, 115, 22, 0.2); text-decoration: underline 2px rgba(251, 146, 60, 0.95); text-underline-offset: 3px; }
      ::highlight(kelma-young) { background-color: rgba(124, 58, 237, 0.16); text-decoration: underline 2px rgba(167, 139, 250, 0.95); text-underline-offset: 3px; }
      ::highlight(kelma-mature) { text-decoration: underline 2px rgba(16, 185, 129, 0.75); text-underline-offset: 3px; }
      ::highlight(kelma-ignore) { color: rgba(118, 112, 101, 0.85); }
      ::highlight(kelma-newlemma) { text-decoration: underline dotted 2px #a855f7; text-underline-offset: 3px; }
      ::highlight(kelma-tap) { background-color: rgba(252, 211, 77, 0.85); color: #451a03; }`
    ;(document.head || document.documentElement).append(style)
  }

  // Every word of the page, as ranges grouped by state; new words go to the panel.
  function paint() {
    if (!port) return
    const groups = Object.fromEntries(STATES.map(state => [state, []]))
    const fresh = []
    let count = 0
    for (const node of textNodes()) {
      for (const [start, end, text] of wordsOf(node.nodeValue)) {
        if (++count > MAX_WORDS) break
        const key = keyOf(text)
        if (!sentKeys.has(key)) { sentKeys.add(key); fresh.push(key) }
        const state = states[key]
        if (!state || !groups[state] || !highlights) continue
        const range = new Range()
        range.setStart(node, start)
        range.setEnd(node, end)
        groups[state].push(range)
      }
      if (count > MAX_WORDS) break
    }
    if (fresh.length) send({ type: 'words', keys: fresh.slice(0, 20_000) })
    if (!highlights) return
    for (const state of STATES) {
      if (groups[state].length) highlights.set(`kelma-${state}`, new Highlight(...groups[state]))
      else highlights.delete(`kelma-${state}`)
    }
  }
  const repaint = () => { clearTimeout(paintTimer); paintTimer = setTimeout(paint, 400) }

  // The word at a point: the caret's text node and the word around its offset.
  function wordAt(x, y) {
    let node = null
    let offset = 0
    if (document.caretPositionFromPoint) {
      const position = document.caretPositionFromPoint(x, y)
      node = position?.offsetNode
      offset = position?.offset || 0
    } else if (document.caretRangeFromPoint) {
      const range = document.caretRangeFromPoint(x, y)
      node = range?.startContainer
      offset = range?.startOffset || 0
    }
    if (!node || node.nodeType !== Node.TEXT_NODE || node.parentElement?.closest(SKIP)) return null
    for (const [start, end, text] of wordsOf(node.nodeValue)) {
      if (offset < start || offset > end) continue
      const range = new Range()
      range.setStart(node, start)
      range.setEnd(node, end)
      // The caret can sit past a word's end beside empty space: the point must be on the word.
      const box = range.getBoundingClientRect()
      if (x < box.left - 2 || x > box.right + 2 || y < box.top - 2 || y > box.bottom + 2) return null
      return { text, range }
    }
    return null
  }

  // The sentence around a range, for the card's examples and audio.
  function contextOf(range) {
    const block = range.startContainer.parentElement?.closest('p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, dd, dt, figcaption, div, section, article') || range.startContainer.parentElement
    const text = String(block?.innerText || block?.textContent || '').replace(/\s+/g, ' ').trim()
    const word = range.toString().trim()
    if (!text) return word
    const sentences = text.split(/(?<=[.!?。！？؟])\s+/)
    return (sentences.find(sentence => sentence.includes(word)) || text).slice(0, 600)
  }

  function choose(text, range) {
    if (highlights) highlights.set('kelma-tap', new Highlight(range))
    send({ type: 'word', text, context: contextOf(range) })
  }

  const ours = event => event.composedPath().some(element => element === pill)
  // Shift-click after a tap: the phrase from the tapped word to this one.
  let lastTapped = null
  function onClick(event) {
    if (!port || event.button !== 0 || event.metaKey || event.ctrlKey || ours(event)) return
    const selection = document.getSelection()
    if (selection && !selection.isCollapsed && selection.toString().trim()) return // a phrase: onPointerUp
    const word = wordAt(event.clientX, event.clientY)
    if (!word) return
    // The tap is for Kelma (links in the text open with ⌘/Ctrl-click).
    event.preventDefault()
    event.stopPropagation()
    if (event.shiftKey && lastTapped) {
      const range = new Range()
      const forward = lastTapped.compareBoundaryPoints(Range.START_TO_START, word.range) <= 0
      const [from, to] = forward ? [lastTapped, word.range] : [word.range, lastTapped]
      range.setStart(from.startContainer, from.startOffset)
      range.setEnd(to.endContainer, to.endOffset)
      const text = range.toString().replace(/\s+/g, ' ').trim()
      if (text && text.length <= 300) { document.getSelection()?.removeAllRanges(); choose(text, range); return }
    }
    lastTapped = word.range
    choose(word.text, word.range)
  }
  function onMouseDown(event) {
    if (!port || event.button !== 0 || !event.shiftKey || !lastTapped || ours(event)) return
    if (wordAt(event.clientX, event.clientY)) event.preventDefault()
  }
  function onPointerUp(event) {
    if (!port || event.button !== 0 || event.shiftKey || ours(event)) return
    setTimeout(() => {
      const selection = document.getSelection()
      const text = selection && !selection.isCollapsed ? selection.toString().replace(/\s+/g, ' ').trim() : ''
      if (!text || text.length > 300 || !HAS_WORD.test(text)) return
      const range = selection.getRangeAt(0).cloneRange()
      if (range.commonAncestorContainer.parentElement?.closest?.(SKIP)) return
      choose(text, range)
    }, 0)
  }

  // Reading the page counts as study (the panel's timer).
  let lastActivity = 0
  function onActivity() {
    if (!port || document.visibilityState !== 'visible') return
    const now = Date.now()
    if (now - lastActivity < ACTIVITY_EVERY_MS) return
    lastActivity = now
    send({ type: 'activity' })
  }

  function showPill() {
    if (pill) { pill.hidden = false; return }
    pill = document.createElement('kelma-reader-pill')
    const root = pill.attachShadow({ mode: 'open' })
    const css = document.createElement('style')
    css.textContent = `
      :host { all: initial; position: fixed; right: 16px; bottom: 16px; z-index: 2147483646; }
      .pill { display: flex; align-items: center; gap: 8px; padding: 6px 6px 6px 12px; border-radius: 999px; background: rgba(16, 20, 18, 0.92); color: #fff;
        font: 600 12px/1.2 system-ui, -apple-system, sans-serif; box-shadow: 0 6px 24px rgba(0,0,0,0.25); }
      .dot { width: 8px; height: 8px; border-radius: 999px; background: #7fbd90; }
      .hint { font-weight: 500; color: rgba(255,255,255,0.7); }
      button { all: unset; cursor: pointer; padding: 4px 10px; border-radius: 999px; background: rgba(255,255,255,0.14); }
      button:hover { background: rgba(255,255,255,0.24); }
      button:focus-visible { outline: 2px solid #7fbd90; }`
    const box = document.createElement('div')
    box.className = 'pill'
    box.setAttribute('role', 'status')
    const dot = document.createElement('span')
    dot.className = 'dot'
    const label = document.createElement('span')
    const hint = document.createElement('span')
    hint.className = 'hint'
    hint.textContent = ` · tap words · ${LINK_KEY}-click for links`
    label.append('Kelma', hint)
    const off = document.createElement('button')
    off.type = 'button'
    off.textContent = 'Off'
    off.addEventListener('click', event => { event.stopPropagation(); stop() })
    box.append(dot, label, off)
    root.append(css, box)
    document.documentElement.append(pill)
  }

  const send = message => { try { port?.postMessage(message) } catch { stop() } }

  function stop() {
    const current = port
    port = null
    clearTimeout(paintTimer)
    observer?.disconnect()
    observer = null
    if (pill) pill.hidden = true
    if (highlights) for (const name of [...STATES, 'tap']) highlights.delete(`kelma-${name}`)
    sentKeys.clear()
    try { current?.disconnect() } catch {}
  }

  document.addEventListener('click', onClick, true)
  document.addEventListener('mousedown', onMouseDown, true)
  document.addEventListener('pointerup', onPointerUp, true)
  for (const type of ['scroll', 'wheel', 'mousemove', 'keydown', 'touchmove', 'selectionchange']) {
    document.addEventListener(type, onActivity, { capture: true, passive: true })
  }

  // In Kelma's PDF view (an extension page, where nothing can be injected) the
  // panel connects by name, for this tab only.
  const extensionPage = /-extension:$/.test(location.protocol)
  let myTabId = null
  if (extensionPage) {
    void api.tabs?.getCurrent?.().then(current => {
      myTabId = current?.id ?? null
      // The panel may have tried before this page knew its tab: it tries again.
      void api.runtime.sendMessage({ type: 'lle-reader-ready' }).catch(() => {})
    }, () => {})
  }
  api.runtime.onConnect.addListener(next => {
    const name = extensionPage ? `kelma-page-words@${myTabId}` : 'kelma-page-words'
    if (next.name !== name || next.sender?.id !== api.runtime.id) return
    stop()
    port = next
    port.onDisconnect.addListener(() => { if (port === next) stop() })
    port.onMessage.addListener(message => {
      if (message?.type === 'start') {
        try { segmenter = message.lang && Intl.Segmenter ? new Intl.Segmenter(message.lang, { granularity: 'word' }) : null } catch { segmenter = null }
        states = message.states || {}
        ensureStyle()
        showPill()
        observer = new MutationObserver(mutations => {
          if (mutations.some(mutation => !(mutation.target instanceof Element && mutation.target.closest('kelma-reader-pill')))) repaint()
        })
        observer.observe(document.body || document.documentElement, { childList: true, subtree: true, characterData: true })
        paint()
      } else if (message?.type === 'states') {
        // The panel's answer (and any change): the words' states and new lemmas.
        states = { ...states, ...message.states }
        for (const key of message.cleared || []) delete states[key]
        repaint()
      }
    })
  })
})()
