// Kelma's Card Maker in the panel (Kelma accounts): Make card (in the inspector,
// or a typed word) writes a card on kelma.tech (meaning, sentences, audio, a
// picture, and the scene from the video); the learner reviews it here and adds
// it to the deck. As on kelma.tech, the queues: Ready (every card waiting to be
// added, wherever it was made), Being made, and Added.

const $ = id => document.getElementById(id)

export function createMadeCards({ kelma, study, onCount, onAdded }) {
  const list = $('generated-cards')
  const rows = $('card-rows')
  let player = null
  let queue = 'ready'
  let loading = 0

  // The cards waiting (and being written here): the Cards tab's count.
  const open = () => list.querySelectorAll('.made-card:not(.failed)').length
  const count = () => {
    $('ready-count').textContent = open() ? String(open()) : ''
    onCount(open())
  }

  function play(url, button) {
    if (!url) return
    player?.pause()
    player = new Audio(url)
    button?.setAttribute('aria-busy', 'true')
    player.addEventListener('ended', () => button?.removeAttribute('aria-busy'), { once: true })
    void player.play().catch(() => button?.removeAttribute('aria-busy'))
  }

  function sentenceRow(text, translation, url) {
    const row = document.createElement('li')
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'play'
    button.innerHTML = '<svg class="ico"><use href="#i-play"/></svg>'
    button.setAttribute('aria-label', `Play “${text}”`)
    button.disabled = !url
    button.addEventListener('click', () => play(url, button))
    const body = document.createElement('span')
    body.dir = 'auto'
    body.textContent = text
    if (translation) {
      const small = document.createElement('span')
      small.className = 'translation'
      small.textContent = translation
      body.append(small)
    }
    row.append(button, body)
    return row
  }

  // The card's shape while Kelma writes it.
  function pendingCard(word) {
    const card = document.createElement('article')
    card.className = 'made-card pending'
    card.setAttribute('aria-busy', 'true')
    card.innerHTML = '<div class="skeleton"><span class="picture"></span><p></p><span></span><span></span></div>'
    card.querySelector('p').textContent = `Writing a card for “${word}”…`
    return card
  }

  function renderCard(element, data) {
    const fragment = $('card-template').content.cloneNode(true)
    const card = fragment.querySelector('.made-card')
    const image = card.querySelector('.made-card-picture')
    if (data.img_url) {
      image.src = data.img_url
      image.hidden = false
      image.addEventListener('error', () => { image.hidden = true }, { once: true })
    }
    const learning = card.querySelector('.card-learning')
    const base = card.querySelector('.card-base')
    learning.value = String(data.non_english_word || '')
    base.value = String(data.english_word || '')
    const sentences = card.querySelector('.card-sentences')
    const urls = Array.isArray(data.audio?.sentenceUrls) ? data.audio.sentenceUrls : []
    sentences.append(sentenceRow(learning.value, base.value, data.audio?.backWordUrl))
    ;(data.non_english_sentences || []).slice(0, 2).forEach((text, i) => {
      sentences.append(sentenceRow(String(text), String(data.english_sentences?.[i] || ''), urls[i]))
    })
    const notes = [
      data.scene_word_audio ? 'The word is spoken in the video’s own voice.' : '',
      data.image_error ? `No picture this time (${data.image_error}).` : '',
      data.audio_error ? `No audio this time (${data.audio_error}).` : ''
    ].filter(Boolean)
    const note = card.querySelector('.card-note')
    note.textContent = notes.join(' ')
    note.hidden = !notes.length

    card.dataset.deck = String(data.deck_name || '')
    card.querySelector('.card-add').textContent = `Add to ${study().deck || data.deck_name || 'deck'}`
    const buttons = card.querySelectorAll('button.card-add, button.card-discard')
    const busy = on => buttons.forEach(button => { button.disabled = on })
    card.dataset.id = String(data.id || '')
    const done = () => { card.remove(); count() }

    card.querySelector('.card-discard').addEventListener('click', async () => {
      busy(true)
      try { await kelma().deleteCard(data.id); done() } catch (err) { note.textContent = err.message; note.hidden = false; busy(false) }
    })
    card.querySelector('.card-add').addEventListener('click', async () => {
      busy(true)
      note.hidden = false
      note.textContent = 'Adding to your deck…'
      try {
        const api = kelma()
        const { deck, from, to, videoSettings } = study()
        const word = learning.value.trim()
        const meaning = base.value.trim()
        if (!word || !meaning) throw new Error('The card needs both the word and its meaning.')
        if (word !== String(data.non_english_word || '') || meaning !== String(data.english_word || '')) {
          await api.updateCardWords(data.id, word, meaning)
        }
        const result = await api.uploadCard(data.id, deck || data.deck_name)
        const synced = (result?.uploadedToSync ?? result?.uploadedToAnki) !== false
        const cardId = String(result?.frontData?.result || '')
        // The word now has a card: it shows as New (and its forms with it).
        if (synced && cardId && videoSettings?.autoCardLink !== false) {
          void api.linkCardWord(word, cardId, { from, to, deck, videoSettings }).then(() => onAdded(word), () => {})
        }
        done()
        onCount(open(), synced ? `“${word}” is in ${deck}.` : `“${word}” is saved to ${deck} and will sync soon.`)
      } catch (err) {
        note.textContent = err.message || 'Could not add the card.'
        busy(false)
      }
    })
    element.replaceWith(fragment)
  }

  const ago = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  function when(date) {
    const time = Date.parse(date || '')
    if (!Number.isFinite(time)) return ''
    const minutes = Math.round((time - Date.now()) / 60_000)
    if (Math.abs(minutes) < 60) return ago.format(minutes, 'minute')
    if (Math.abs(minutes) < 60 * 24) return ago.format(Math.round(minutes / 60), 'hour')
    return ago.format(Math.round(minutes / (60 * 24)), 'day')
  }
  function row(card, { making = false } = {}) {
    const item = document.createElement('li')
    const word = document.createElement('strong')
    word.dir = 'auto'
    word.textContent = String(card.non_english_word || card.text || card.word || 'A card')
    const time = document.createElement('span')
    time.className = 'when'
    time.textContent = when(card.uploaded_at || card.date)
    const detail = document.createElement('span')
    detail.className = 'fine'
    detail.dir = 'auto'
    detail.textContent = [making ? 'Being written' : card.english_word, card.deck_name || card.deckName].filter(Boolean).join(' · ')
    item.append(word, time, detail)
    return item
  }

  // Ready: every card waiting, newest first; the ones shown already stay.
  async function loadReady() {
    const api = kelma()
    if (!api) return
    const ticket = ++loading
    const cards = await api.readyCards().catch(() => null)
    if (!cards || ticket !== loading) return
    const shown = new Set([...list.querySelectorAll('.made-card[data-id]')].map(card => card.dataset.id))
    for (const card of cards.sort((a, b) => Date.parse(b?.date || 0) - Date.parse(a?.date || 0))) {
      if (!card?.id || shown.has(String(card.id))) continue
      const placeholder = document.createElement('div')
      list.append(placeholder)
      renderCard(placeholder, card)
    }
    count()
  }

  async function loadRows(kind) {
    const api = kelma()
    if (!api) return
    const ticket = ++loading
    rows.replaceChildren()
    const cards = await (kind === 'making' ? api.processingCards() : api.insertedCards()).catch(() => null)
    if (ticket !== loading) return
    const sorted = (cards || []).sort((a, b) => Date.parse(b?.uploaded_at || b?.date || 0) - Date.parse(a?.uploaded_at || a?.date || 0)).slice(0, 50)
    rows.replaceChildren(...sorted.map(card => row(card, { making: kind === 'making' })))
    $('cards-empty').hidden = sorted.length > 0
    $('cards-empty-text').textContent = kind === 'making' ? 'No cards are being written right now.' : 'Cards you add to your decks show here.'
  }

  return {
    /** Ready, Being made or Added (from kelma.tech). */
    async show(next = queue) {
      queue = next
      list.hidden = queue !== 'ready'
      rows.hidden = queue === 'ready'
      if (queue === 'ready') {
        await loadReady()
        $('cards-empty').hidden = open() > 0
      } else {
        await loadRows(queue)
      }
    },
    /** body: what /post_card takes; scene: a promise of the scene, or null. */
    async make(word, body, scene) {
      const placeholder = pendingCard(word)
      list.prepend(placeholder)
      count()
      try {
        const captured = scene ? await scene : null
        const response = await kelma().postCard({ ...body, ...(captured ? { scene: captured } : {}) })
        if (!response?.data?.id) throw new Error('Kelma did not return the card.')
        renderCard(placeholder, response.data)
        return response.data
      } catch (err) {
        placeholder.className = 'made-card failed'
        placeholder.removeAttribute('aria-busy')
        placeholder.replaceChildren()
        const message = document.createElement('p')
        message.className = 'message error'
        message.textContent = `The card for “${word}” couldn’t be made. ${err.message || ''}`.trim()
        const dismiss = document.createElement('button')
        dismiss.type = 'button'
        dismiss.className = 'link small align-start'
        dismiss.textContent = 'Dismiss'
        dismiss.addEventListener('click', () => { placeholder.remove(); count() })
        placeholder.append(message, dismiss)
        count()
        throw err
      }
    },
    // The deck changed: the cards go to the new one.
    relabel() {
      for (const card of list.querySelectorAll('.made-card')) {
        const button = card.querySelector('.card-add')
        if (button && !button.disabled) button.textContent = `Add to ${study().deck || card.dataset.deck || 'deck'}`
      }
    },
    clear() {
      player?.pause()
      loading++
      list.replaceChildren()
      rows.replaceChildren()
      count()
    }
  }
}
