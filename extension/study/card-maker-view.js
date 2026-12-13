// kelma.tech's Card Maker, as Study and the Media Helper showed it (PostCard,
// compact, with its queues on top, and CardComponent): the header with the
// queues, the counter (n/N), Flip, Redo, Reject and Accept; the card itself with
// its two faces — the front (Base meaning, its sentences, the picture) and the
// back (Learning word or phrase, its sentences with their audio, the scene,
// forms, dialect, the reading blurred until tapped, the grammar explanation) —
// and the progress of a card being written or added. The same view for every
// account: Kelma's cards when kelma.tech's own Card Maker isn't there, and the
// cards made from the learner's own sources (KelmaConnect, their sync server).
//
// Cards have kelma.tech's shape: { id, english_word, english_sentences,
// non_english_word, non_english_sentences, img_url, image_source, audio:
// { frontWordUrl, backWordUrl, sentenceUrls, sceneVideoUrl }, forms,
// dialect_word, dialect, dialect_primary, transliteration, ipa,
// pronunciation_guide, grammar_explanation, generation_error, image_warning,
// date, loading, uploading, progress: { label, step, total, pct } }.

const SVG = 'http://www.w3.org/2000/svg'
// heroicons (24 solid), as kelma.tech's buttons
const ICONS = {
  flip: 'M15.97 2.47a.75.75 0 0 1 1.06 0l4.5 4.5a.75.75 0 0 1 0 1.06l-4.5 4.5a.75.75 0 1 1-1.06-1.06l3.22-3.22H7.5a.75.75 0 0 1 0-1.5h11.69l-3.22-3.22a.75.75 0 0 1 0-1.06Zm-7.94 9a.75.75 0 0 1 0 1.06l-3.22 3.22H16.5a.75.75 0 0 1 0 1.5H4.81l3.22 3.22a.75.75 0 1 1-1.06 1.06l-4.5-4.5a.75.75 0 0 1 0-1.06l4.5-4.5a.75.75 0 0 1 1.06 0Z',
  redo: 'M4.755 10.059a7.5 7.5 0 0 1 12.548-3.364l1.903 1.903h-3.183a.75.75 0 1 0 0 1.5h4.992a.75.75 0 0 0 .75-.75V4.356a.75.75 0 0 0-1.5 0v3.18l-1.9-1.9A9 9 0 0 0 3.306 9.67a.75.75 0 1 0 1.45.388Zm15.408 3.352a.75.75 0 0 0-.919.53 7.5 7.5 0 0 1-12.548 3.364l-1.902-1.903h3.183a.75.75 0 0 0 0-1.5H2.984a.75.75 0 0 0-.75.75v4.992a.75.75 0 0 0 1.5 0v-3.18l1.9 1.9a9 9 0 0 0 15.059-4.035.75.75 0 0 0-.53-.918Z',
  reject: 'M5.47 5.47a.75.75 0 0 1 1.06 0L12 10.94l5.47-5.47a.75.75 0 1 1 1.06 1.06L13.06 12l5.47 5.47a.75.75 0 1 1-1.06 1.06L12 13.06l-5.47 5.47a.75.75 0 0 1-1.06-1.06L10.94 12 5.47 6.53a.75.75 0 0 1 0-1.06Z',
  accept: 'M19.916 4.626a.75.75 0 0 1 .208 1.04l-9 13.5a.75.75 0 0 1-1.154.114l-6-6a.75.75 0 0 1 1.06-1.06l5.353 5.353 8.493-12.74a.75.75 0 0 1 1.04-.207Z',
  prev: 'M7.72 12.53a.75.75 0 0 1 0-1.06l7.5-7.5a.75.75 0 1 1 1.06 1.06L9.31 12l6.97 6.97a.75.75 0 1 1-1.06 1.06l-7.5-7.5Z',
  next: 'M16.28 11.47a.75.75 0 0 1 0 1.06l-7.5 7.5a.75.75 0 0 1-1.06-1.06L14.69 12 7.72 5.03a.75.75 0 0 1 1.06-1.06l7.5 7.5Z',
  speaker: 'M13.5 4.06c0-1.336-1.616-2.005-2.56-1.06l-4.5 4.5H4.508c-1.141 0-2.318.664-2.66 1.905A9.76 9.76 0 0 0 1.5 12c0 .898.121 1.768.35 2.595.341 1.24 1.518 1.905 2.659 1.905h1.93l4.5 4.5c.945.945 2.561.276 2.561-1.06V4.06ZM18.584 5.106a.75.75 0 0 1 1.06 0c3.808 3.807 3.808 9.98 0 13.788a.75.75 0 0 1-1.06-1.06 8.25 8.25 0 0 0 0-11.668.75.75 0 0 1 0-1.06Z M15.932 7.757a.75.75 0 0 1 1.061 0 6 6 0 0 1 0 8.486.75.75 0 0 1-1.06-1.061 4.5 4.5 0 0 0 0-6.364.75.75 0 0 1 0-1.06Z',
  stop: 'M4.5 7.5a3 3 0 0 1 3-3h9a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-9a3 3 0 0 1-3-3v-9Z'
}

function icon(name, size = 20) {
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('fill', 'currentColor')
  svg.setAttribute('aria-hidden', 'true')
  for (const d of ICONS[name].split(' M').map((part, i) => (i ? `M${part}` : part))) {
    const path = document.createElementNS(SVG, 'path')
    path.setAttribute('fill-rule', 'evenodd')
    path.setAttribute('clip-rule', 'evenodd')
    path.setAttribute('d', d)
    svg.append(path)
  }
  return svg
}

const el = (tag, className, text) => {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

// kelma.tech's date: short date and time, 24-hour — the card's date is the
// learner's local time written as if it were UTC (Kelma's server's way), shown back.
function formattedDate(value) {
  const time = Date.parse(value || '')
  if (!Number.isFinite(time)) return ''
  return new Date(time + new Date().getTimezoneOffset() * -60000).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'medium', hour12: false })
}
/** Now, as Kelma's server dates a card (local time written as UTC). */
export const kelmaNow = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString()

function normalizedForms(raw) {
  let list = []
  if (Array.isArray(raw)) list = raw
  else if (typeof raw === 'string') list = raw.split(/[;,]\s*|\s{2,}/).filter(Boolean)
  return list.map(item => {
    if (typeof item === 'string') return { label: item, full: item }
    const form = item?.form || item?.text || ''
    const desc = item?.description || item?.tag || item?.info || ''
    return { label: desc ? `${form} — ${desc}` : form, full: desc ? `${form} (${desc})` : form }
  }).filter(form => form.label)
}

const sameWord = (a, b) => String(a || '').normalize('NFC').replace(/[\u064B-\u0652\u0670]/g, '').trim().toLocaleLowerCase() ===
  String(b || '').normalize('NFC').replace(/[\u064B-\u0652\u0670]/g, '').trim().toLocaleLowerCase()

/**
 * The Card Maker in an element. queues: [{ value, label }]; cards(queue) gives
 * the queue's cards; editable(queue): their words can be edited and they can be
 * accepted; actions: { accept(card), reject(card), redo(card), queue(value) }.
 * prompt: { deck(), placeholder, chips(word) → Promise<string[]>, make(word) } or null.
 */
export function createCardMakerView(root, { queues, cards, editable = () => true, actions, prompt = null, emptyMessage = () => 'No cards yet. Make a card or switch view mode.', extras = () => [] }) {
  let queue = queues[0].value
  let index = 0
  let flipped = false
  let player = null
  let playing = ''
  let currentKey = ''

  const panel = el('div', 'cm-panel')
  const head = el('div', 'cm-head')
  const body = el('div', 'cm-body')
  panel.append(head, body)
  root.replaceChildren(panel)
  let promptBox = null

  function stopAudio() {
    player?.pause()
    player = null
    playing = ''
    root.querySelectorAll('video.cm-scene').forEach(video => video.pause())
  }
  function play(url, key, render) {
    if (!url) return
    if (player && playing === key) { stopAudio(); render(); return }
    stopAudio()
    const audio = new Audio(url)
    player = audio
    playing = key
    audio.onended = audio.onerror = () => { if (player === audio) { stopAudio(); render() } }
    void audio.play().catch(() => { if (player === audio) { stopAudio(); render() } })
    render()
  }

  const group = () => cards(queue) || []
  const current = () => group()[index] || null
  const keyOf = card => String(card?.id || card?.tempId || '')

  function headButton(name, title, onClick, { tone = '', disabled = false } = {}) {
    const button = el('button', `cm-icon${tone ? ` ${tone}` : ''}`)
    button.type = 'button'
    button.title = title
    button.setAttribute('aria-label', title)
    button.disabled = disabled
    button.append(icon(name))
    button.addEventListener('click', onClick)
    return button
  }

  function renderHead() {
    head.replaceChildren()
    const card = current()
    const progress = card?.progress || null
    const busy = Boolean(card && (card.loading || card.uploading))
    if (progress || busy) {
      const bar = el('div', 'cm-head-bar')
      const fill = el('div', progress ? 'cm-head-fill' : 'cm-head-fill stripe')
      if (progress) fill.style.width = `${progress.pct}%`
      bar.append(fill)
      head.append(bar)
    }
    if (progress) {
      const row = el('div', 'cm-progress')
      row.append(el('span', 'cm-spin'), el('span', 'cm-progress-label', progress.label), el('span', 'cm-progress-steps', `Step ${progress.step}/${progress.total} · ${progress.pct}%`))
      head.append(row)
    }
    const line = el('div', 'cm-head-row')
    // The queues, beside the counter (Study's side panel).
    if (queues.length > 1) {
      const toggle = el('div', 'cm-queues')
      toggle.setAttribute('role', 'group')
      toggle.setAttribute('aria-label', 'Card queue')
      for (const item of queues) {
        const button = el('button', '', item.label)
        button.type = 'button'
        button.setAttribute('aria-pressed', String(queue === item.value))
        button.addEventListener('click', () => {
          if (queue === item.value) return
          queue = item.value
          index = 0
          flipped = false
          stopAudio()
          actions.queue?.(queue)
          render()
        })
        toggle.append(button)
      }
      line.append(toggle)
    }
    const total = group().length
    const nav = el('div', 'cm-nav')
    nav.append(
      headButton('prev', 'Previous', () => { if (index > 0) { index--; render() } }, { disabled: index <= 0 }),
      el('span', 'cm-count', `${total ? index + 1 : 0}/${total}`),
      headButton('next', 'Next', () => { if (index < total - 1) { index++; render() } }, { disabled: index >= total - 1 })
    )
    const has = Boolean(card && !card.loading)
    const acts = el('div', 'cm-actions')
    acts.append(headButton('flip', 'Flip', () => { flipped = !flipped; render() }, { disabled: !has }))
    if (editable(queue)) {
      acts.append(
        headButton('redo', 'Redo', () => { if (has) void actions.redo(card) }, { disabled: !has || !actions.redo }),
        headButton('reject', 'Reject', () => { if (has) void actions.reject(card) }, { tone: 'danger', disabled: !has }),
        headButton('accept', 'Accept', () => { if (has) void actions.accept(card) }, { tone: 'ok', disabled: !has || card.uploading })
      )
    }
    line.append(nav, acts)
    head.append(line)
  }

  // CardComponent: the two faces.
  function renderCard(card) {
    const canEdit = editable(queue)
    const audio = card.audio || {}
    const sentenceUrls = Array.isArray(audio.sentenceUrls) ? audio.sentenceUrls : []
    const scenePicture = card.image_source === 'scene' || card.image_side === 'answer'
    const wrap = el('div', 'kcard')
    const inner = el('div', `kcard-inner${flipped ? ' flipped' : ''}`)
    const rerender = () => render()

    const labelled = (text) => el('span', 'kcard-label', text)
    const wordInput = (field, label) => {
      const input = el('input', 'kcard-input')
      input.type = 'text'
      input.value = String(card[field] || '')
      input.maxLength = 300
      input.dir = 'auto'
      input.readOnly = !canEdit
      input.setAttribute('aria-label', label)
      input.addEventListener('click', event => event.stopPropagation())
      input.addEventListener('input', () => { card[field] = input.value })
      return input
    }
    const smallButton = (text, onClick) => {
      const button = el('button', 'kcard-small', text)
      button.type = 'button'
      button.addEventListener('click', event => { event.stopPropagation(); onClick() })
      return button
    }
    const picture = () => {
      const box = el('div', 'kcard-image')
      const img = el('img')
      img.src = card.img_url
      img.alt = ''
      img.addEventListener('error', () => { box.replaceChildren(el('div', 'kcard-image-missing', 'Image unavailable')) }, { once: true })
      box.append(img)
      const credit = card.image_attribution && (card.image_attribution.text || card.image_attribution.author)
      if (credit) box.append(el('p', 'kcard-credit', String(credit)))
      return box
    }

    // Front (in flow: its height is the card's)
    const front = el('div', 'kcard-face kcard-front')
    const frontBody = el('div', 'kcard-scroll')
    frontBody.append(labelled('Base meaning'), wordInput('english_word', 'Base card meaning'))
    if (card.generation_error) {
      const error = el('p', 'kcard-error', card.generation_error)
      error.setAttribute('role', 'alert')
      frontBody.append(error)
    }
    if (audio.frontWordUrl) frontBody.append(smallButton(playing === 'front' ? 'Stop word audio' : 'Play word audio', () => play(audio.frontWordUrl, 'front', rerender)))
    for (const sentence of card.english_sentences || []) if (sentence) frontBody.append(el('p', 'kcard-sentence', sentence))
    if (card.img_url && !scenePicture) frontBody.append(picture())
    if (card.image_warning) frontBody.append(el('p', 'kcard-warning', card.image_warning))
    front.append(frontBody)
    const date = formattedDate(card.date)
    if (date) front.append(el('div', 'kcard-date', date))

    // Back (over the front, its height; scrolls when taller)
    const back = el('div', 'kcard-face kcard-back')
    const backBody = el('div', 'kcard-scroll')
    backBody.append(labelled('Learning word or phrase'), wordInput('non_english_word', 'Learning card word or phrase'))
    if (audio.backWordUrl) {
      const row = el('div', 'kcard-row')
      row.append(smallButton(playing === 'back' ? 'Stop word audio' : 'Play word audio', () => play(audio.backWordUrl, 'back', rerender)))
      backBody.append(row)
    }
    let sceneVideo = null
    ;(card.non_english_sentences || []).forEach((sentence, i) => {
      if (!sentence) return
      const row = el('div', 'kcard-line')
      const text = el('p', '', sentence)
      text.dir = 'auto'
      row.append(text)
      const url = sentenceUrls[i] || (i === 0 && audio.sceneVideoUrl ? 'scene' : '')
      if (url) {
        const key = `sentence-${i}`
        const button = el('button', 'kcard-speaker')
        button.type = 'button'
        const on = playing === key
        button.title = on ? 'Stop sentence audio' : `Play sentence ${i + 1} audio`
        button.setAttribute('aria-label', button.title)
        button.setAttribute('aria-pressed', String(on))
        button.append(icon(on ? 'stop' : 'speaker', on ? 14 : 16))
        button.addEventListener('click', event => {
          event.stopPropagation()
          if (i === 0 && sceneVideo) {
            stopAudio()
            if (!sceneVideo.paused) { sceneVideo.pause(); return }
            sceneVideo.currentTime = 0
            void sceneVideo.play().catch(() => {})
            return
          }
          play(sentenceUrls[i], key, rerender)
        })
        row.append(button)
      }
      backBody.append(row)
    })
    if (audio.sceneVideoUrl) {
      sceneVideo = el('video', 'cm-scene')
      sceneVideo.src = `${audio.sceneVideoUrl}#t=0.001`
      if (audio.sceneVideoPosterUrl) sceneVideo.poster = audio.sceneVideoPosterUrl
      sceneVideo.controls = true
      sceneVideo.playsInline = true
      sceneVideo.preload = 'metadata'
      sceneVideo.addEventListener('click', event => event.stopPropagation())
      backBody.append(sceneVideo)
    }
    if (card.img_url && scenePicture) backBody.append(picture())
    const forms = normalizedForms(card.forms)
    if (forms.length) {
      const box = el('div', 'kcard-forms')
      box.append(el('div', 'kcard-forms-title', 'Forms'))
      const list = el('ul')
      for (const form of forms) { const item = el('li', '', form.label); item.title = form.full; list.append(item) }
      box.append(list)
      backBody.append(box)
    }
    if (card.dialect_primary && card.dialect) {
      const marker = el('div', 'kcard-dialect-mark')
      marker.append(el('span', '', `🗣 ${card.dialect}`))
      backBody.append(marker)
    }
    if (card.dialect_word) {
      const row = el('div', 'kcard-dialect')
      const differs = !sameWord(card.dialect_word, card.non_english_word)
      const word = el('span', `kcard-dialect-word ${differs ? 'differs' : 'same'}`)
      if (differs) word.append(el('span', 'kcard-bang', '! '))
      word.append(card.dialect_word)
      row.append(word)
      if (card.dialect_transliteration) row.append(blurred(card.dialect_transliteration, 'kcard-dialect-translit'))
      if (card.dialect_primary) row.append(el('span', 'kcard-muted', ' (Standard)'))
      else if (card.dialect) row.append(el('span', 'kcard-muted', ` (${card.dialect})`))
      backBody.append(row)
    }
    if (card.transliteration || card.ipa) {
      const row = el('div', 'kcard-translit-row')
      const value = el('span', 'kcard-blur kcard-translit')
      if (card.transliteration) value.append(el('span', '', card.transliteration))
      if (card.ipa) value.append(el('span', card.transliteration ? 'kcard-ipa gap' : 'kcard-ipa', `[ ${card.ipa} ]`))
      reveal(value)
      row.append(value)
      backBody.append(row)
    }
    if (card.pronunciation_guide) backBody.append(el('p', 'kcard-guide', `Pronunciation guide: ${card.pronunciation_guide}`))
    if (card.grammar_explanation) {
      const details = el('details', 'kcard-grammar')
      details.addEventListener('click', event => event.stopPropagation())
      const summary = el('summary', '', 'Grammar explanation')
      details.append(summary, el('p', '', card.grammar_explanation))
      backBody.append(details)
    }
    back.append(backBody)
    if (date) back.append(el('div', 'kcard-date', date))

    inner.append(front, back)
    wrap.append(inner)

    // Loading / adding overlay with its progress
    if (card.loading || card.uploading || card.progress) {
      const overlay = el('div', 'kcard-overlay')
      const bar = el('div', 'kcard-overlay-bar')
      const fill = el('div', card.progress ? 'kcard-overlay-fill' : 'kcard-overlay-fill stripe')
      if (card.progress) fill.style.width = `${card.progress.pct}%`
      bar.append(fill)
      overlay.append(bar, el('div', 'kcard-spinner'), el('span', 'kcard-overlay-label', card.progress?.label || (card.uploading ? 'Adding to your deck…' : 'Generating card…')))
      if (card.progress) overlay.append(el('span', 'kcard-overlay-steps', `Step ${card.progress.step} of ${card.progress.total} · ${card.progress.pct}%`))
      wrap.append(overlay)
    }
    return wrap
  }
  function reveal(node) {
    node.title = 'Tap to reveal'
    node.addEventListener('click', () => {
      const shown = node.classList.toggle('shown')
      node.title = shown ? 'Tap to hide' : 'Tap to reveal'
    })
  }
  function blurred(text, className) {
    const node = el('span', `kcard-blur ${className}`, text)
    reveal(node)
    return node
  }

  function renderBody() {
    body.replaceChildren()
    const list = group()
    if (index >= list.length) index = Math.max(0, list.length - 1)
    const card = current()
    if (!card) { body.append(el('p', 'cm-empty', emptyMessage(queue))); return }
    // Every other card starts on its front, the picture's side.
    if (keyOf(card) !== currentKey) { currentKey = keyOf(card); flipped = false }
    body.append(renderCard(card))
    // (KelmaConnect: Update last card, Open Add screen — asbplayer's, beside kelma.tech's.)
    const more = !card.loading && !card.uploading ? extras(card, queue) : []
    if (more.length) {
      const row = el('div', 'cm-extras')
      for (const { label, run } of more) {
        const button = el('button', 'cm-extra', label)
        button.type = 'button'
        button.addEventListener('click', () => void run(card))
        row.append(button)
      }
      body.append(row)
    }
  }

  function renderPrompt() {
    if (!prompt) return
    if (!promptBox) {
      promptBox = el('form', 'cm-prompt')
      const label = el('label', 'cm-prompt-label', 'Word or phrase')
      const input = el('input', 'cm-prompt-input')
      input.type = 'text'
      input.placeholder = prompt.placeholder || 'e.g., laufen / to run'
      input.maxLength = 200
      input.dir = 'auto'
      input.autocomplete = 'off'
      input.spellcheck = false
      label.htmlFor = input.id = `cm-word-${Math.random().toString(36).slice(2, 8)}`
      const deck = el('p', 'cm-prompt-deck')
      const chips = el('div', 'cm-chips')
      const make = el('button', 'cm-make', 'Make card')
      make.type = 'submit'
      promptBox.append(label, input, deck, chips, make)
      root.append(promptBox)
      let ticket = 0
      let timer = 0
      input.addEventListener('input', () => {
        make.disabled = !input.value.trim() || !prompt.deck()
        clearTimeout(timer)
        const word = input.value.trim()
        if (!word || !prompt.chips) { chips.replaceChildren(); return }
        timer = setTimeout(async () => {
          const mine = ++ticket
          const list = await prompt.chips(word).catch(() => [])
          if (mine !== ticket) return
          chips.replaceChildren()
          if (!list.length) return
          chips.append(el('p', 'cm-chips-title', `Translations (${list.length})`))
          const row = el('div', 'cm-chip-row')
          for (const text of list.slice(0, 4)) {
            const chip = el('button', 'cm-chip', text)
            chip.type = 'button'
            chip.title = `Use: ${text}`
            chip.addEventListener('click', () => { input.value = text; input.dispatchEvent(new Event('input')) })
            row.append(chip)
          }
          chips.append(row)
        }, 450)
      })
      promptBox.addEventListener('submit', event => {
        event.preventDefault()
        const word = input.value.trim()
        if (!word || !prompt.deck()) return
        prompt.make(word)
        input.value = ''
        chips.replaceChildren()
        make.disabled = true
      })
      make.disabled = true
    }
    const deck = promptBox.querySelector('.cm-prompt-deck')
    deck.replaceChildren('Deck: ', el('span', '', prompt.deck() || '—'))
  }

  function render() {
    renderHead()
    renderBody()
    renderPrompt()
  }

  render()
  return {
    render,
    get queue() { return queue },
    /** Shows a queue (and its newest card, or a given one). */
    show(next, card = null) {
      if (next && next !== queue) { queue = next; flipped = false; stopAudio() }
      const list = group()
      if (card) { const at = list.indexOf(card); if (at >= 0) index = at }
      render()
    },
    focus(card) { const at = group().indexOf(card); if (at >= 0) { index = at; render() } },
    stop: stopAudio
  }
}

/**
 * The staged progress kelma.tech shows while a card is written or added: each
 * stage advances with time (to 90 %) until done(). onChange re-renders.
 */
export function cardTimeline(card, stages, onChange) {
  const EST = { text: 2600, audio: 3200, image: 12000, upload: 2200, link: 1500, scene: 2500 }
  let at = 0
  let started = Date.now()
  const apply = pct => { card.progress = { label: stages[at].label, step: at + 1, total: stages.length, pct: Math.max(1, Math.min(90, Math.round(pct))) }; onChange() }
  apply(0)
  const timer = setInterval(() => {
    const duration = EST[stages[at].key] || 3000
    const elapsed = Date.now() - started
    apply(((at + Math.min(0.92, elapsed / duration)) / stages.length) * 100)
    if (elapsed >= duration && at < stages.length - 1) { at++; started = Date.now() }
  }, 200)
  return {
    done() { clearInterval(timer); card.progress = { label: 'Done', step: stages.length, total: stages.length, pct: 100 }; onChange(); setTimeout(() => { card.progress = null; onChange() }, 500) },
    fail() { clearInterval(timer); card.progress = null; onChange() }
  }
}
