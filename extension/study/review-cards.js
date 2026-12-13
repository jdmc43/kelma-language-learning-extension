// Cards to review before they're added, for learners without Kelma's card writer
// (KelmaConnect, or their own sync server) — as the Media Helper's Card Maker
// showed Kelma's: the scene's picture, the word and its meaning, the line with
// its audio and translation, all editable; then Add to the deck, or Discard.
// What's filled in comes from the learner's own sources (cardValues in study.js).

const $ = id => document.getElementById(id)

const PARTS = [
  ['reading', 'Reading'],
  ['notes', 'Notes'],
  ['source', 'Where it’s from'],
  ['url', 'Link']
]

export function createReviewCards({ study, via, add, extras = () => [], onCount, onAdded, status }) {
  const list = $('review-cards')
  const drafts = new Set()
  let player = null

  const count = () => onCount(drafts.size)

  function input(className, value, label, { multiline = false, dir = 'auto' } = {}) {
    const field = document.createElement(multiline ? 'textarea' : 'input')
    if (multiline) {
      // As tall as its text.
      field.rows = 1
      const fit = () => { field.style.height = 'auto'; field.style.height = `${field.scrollHeight + 2}px` }
      field.addEventListener('input', fit)
      requestAnimationFrame(fit)
    } else field.type = 'text'
    field.className = className
    field.maxLength = 4000
    field.dir = dir
    field.value = value || ''
    field.setAttribute('aria-label', label)
    field.placeholder = label
    return field
  }

  function playButton(draft) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'play'
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('class', 'ico')
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use')
    use.setAttribute('href', '#i-play')
    svg.append(use)
    button.append(svg)
    button.setAttribute('aria-label', 'Play the line')
    button.addEventListener('click', () => {
      const audio = draft.media.audio
      if (!audio) return
      player?.pause()
      player = new Audio(`data:audio/${audio.ext === 'wav' ? 'wav' : audio.ext};base64,${audio.data}`)
      button.setAttribute('aria-busy', 'true')
      player.addEventListener('ended', () => button.removeAttribute('aria-busy'), { once: true })
      void player.play().catch(() => button.removeAttribute('aria-busy'))
    })
    return button
  }

  // The card as it'll be added: picture, word, meaning, the line, and the rest under More.
  function render(draft) {
    const { values } = draft
    const card = draft.element
    card.className = 'made-card review'
    card.removeAttribute('aria-busy')
    card.replaceChildren()
    const picture = document.createElement('div')
    picture.className = 'made-card-picture'
    if (draft.media.picture) {
      const img = document.createElement('img')
      img.src = `data:image/jpeg;base64,${draft.media.picture.data}`
      img.alt = 'The scene'
      picture.append(img)
    } else {
      picture.classList.add('empty')
      picture.textContent = draft.taking ? 'Taking the scene from the video…' : 'No picture'
    }
    const body = document.createElement('div')
    body.className = 'made-card-body'
    const fields = {
      word: input('card-learning', values.word, values.word || !values.sentence ? 'Word' : 'Word (none: a card for the whole line)'),
      meaning: input('card-base', values.meaning, values.word ? 'Meaning' : 'Meaning (optional)')
    }
    const sentences = document.createElement('ul')
    sentences.className = 'card-sentences'
    const line = document.createElement('li')
    const lineBody = document.createElement('span')
    fields.sentence = input('card-line', values.sentence, 'The line', { multiline: true })
    fields.translation = input('card-line-translation', values.translation, 'Its translation')
    lineBody.append(fields.sentence, fields.translation)
    const play = playButton(draft)
    play.disabled = !draft.media.audio
    play.title = draft.media.audio ? 'Play the line' : draft.taking ? 'Taking the line’s audio…' : 'No audio (the line hadn’t played)'
    line.append(play, lineBody)
    sentences.append(line)
    const more = document.createElement('details')
    more.className = 'card-more'
    const summary = document.createElement('summary')
    summary.textContent = 'More'
    more.append(summary)
    for (const [part, label] of PARTS) {
      const wrap = document.createElement('label')
      wrap.className = 'field'
      const name = document.createElement('span')
      name.className = 'label'
      name.textContent = label
      fields[part] = input(`card-${part}`, values[part], label, { multiline: part === 'notes', dir: part === 'url' ? 'ltr' : 'auto' })
      wrap.append(name, fields[part])
      more.append(wrap)
    }
    if (values.reading || values.notes) more.open = true
    for (const [part, field] of Object.entries(fields)) field.addEventListener('input', () => { draft.values[part] = field.value })
    const note = document.createElement('p')
    note.className = 'card-note fine'
    note.textContent = draft.note || ''
    note.hidden = !draft.note
    const actions = document.createElement('div')
    actions.className = 'actions end'
    const discard = document.createElement('button')
    discard.type = 'button'
    discard.className = 'button small quiet danger'
    discard.textContent = 'Discard'
    const addButton = document.createElement('button')
    addButton.type = 'button'
    addButton.className = 'button small primary'
    addButton.textContent = `Add to ${study().deck || 'your deck'}`
    actions.append(discard, addButton)
    // (KelmaConnect: the card added last, or the app's own Add screen.)
    const extraRow = document.createElement('div')
    extraRow.className = 'card-extra'
    for (const [label, act] of extras(draft)) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'link small'
      button.textContent = label
      button.addEventListener('click', () => void act(draft).then(message => { if (message) finish(draft, message) }, err => setNote(draft, err.message)))
      extraRow.append(button)
    }
    body.append(fields.word, fields.meaning, sentences, more, note, actions)
    if (extraRow.children.length) body.append(extraRow)
    card.append(picture, body)
    draft.buttons = [discard, addButton, ...extraRow.querySelectorAll('button')]
    discard.addEventListener('click', () => finish(draft))
    addButton.addEventListener('click', () => void submit(draft))
  }

  function setNote(draft, text) {
    draft.note = text
    const note = draft.element.querySelector('.card-note')
    if (note) { note.textContent = text; note.hidden = !text }
  }
  function finish(draft, message = '') {
    drafts.delete(draft)
    draft.element.remove()
    count()
    if (message) status(message)
  }

  async function submit(draft) {
    const word = String(draft.values.word || '').trim()
    if (!word && !String(draft.values.sentence || '').trim()) { setNote(draft, 'The card needs a word or a line.'); return }
    draft.buttons.forEach(button => { button.disabled = true })
    setNote(draft, draft.taking ? 'Waiting for the scene…' : 'Adding to your deck…')
    try {
      if (draft.taking) await draft.scene
      setNote(draft, 'Adding to your deck…')
      const added = await add({ ...draft.values, word }, draft.captured)
      onAdded({ label: word || draft.values.sentence, detail: draft.values.meaning || draft.values.translation || '', deck: study().deck, noteId: added?.noteId ?? null })
      finish(draft, `Added to ${study().deck}: “${String(word || draft.values.sentence).slice(0, 40)}”`)
    } catch (err) {
      draft.buttons.forEach(button => { button.disabled = false })
      setNote(draft, /duplicate/i.test(err.message) ? 'That card is already in the deck (its first field matches). Turn off Refuse duplicates in Settings → Cards to add it anyway.' : err.message || 'The card couldn’t be added.')
    }
  }

  return {
    get size() { return drafts.size },
    /**
     * A card to review: values (a promise of { word, sentence, meaning, … }) and the
     * scene (a promise of what the overlay captured), shown as each arrives.
     */
    async open({ label, values, scene, sceneMedia }) {
      const element = document.createElement('article')
      element.className = 'made-card pending'
      element.setAttribute('aria-busy', 'true')
      const skeleton = document.createElement('div')
      skeleton.className = 'skeleton'
      const shape = document.createElement('span')
      shape.className = 'picture'
      const text = document.createElement('p')
      text.textContent = `Filling in a card for “${String(label || '').slice(0, 60)}”…`
      skeleton.append(shape, text, document.createElement('span'), document.createElement('span'))
      element.append(skeleton)
      list.prepend(element)
      const draft = { element, values: {}, media: {}, captured: null, taking: Boolean(scene), note: '', buttons: [] }
      draft.scene = Promise.resolve(scene).then(captured => {
        draft.captured = captured
        draft.media = sceneMedia(captured)
        draft.taking = false
        if (drafts.has(draft) && draft.element.classList.contains('review')) render(draft)
        return captured
      }, () => { draft.taking = false })
      drafts.add(draft)
      count()
      try {
        draft.values = { ...await values }
      } catch (err) {
        draft.values = { word: label }
        draft.note = err.message || ''
      }
      if (drafts.has(draft)) render(draft)
      return draft.scene
    },
    clear() {
      for (const draft of drafts) draft.element.remove()
      drafts.clear()
      count()
    },
    get via() { return via() }
  }
}
