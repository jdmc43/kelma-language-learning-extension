// Kelma's Card Maker in the panel (Kelma accounts): the inspector's Make card
// writes a card on kelma.tech (meaning, sentences, audio, a picture, and the
// scene from the video); the learner reviews it here and adds it to the deck.

const $ = id => document.getElementById(id)

export function createMadeCards({ kelma, study, onCount, onAdded }) {
  const list = $('generated-cards')
  let open = 0
  let player = null

  const count = delta => {
    open = Math.max(0, open + delta)
    $('cards-empty').hidden = open > 0
    onCount(open)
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
    button.textContent = '▶'
    button.setAttribute('aria-label', 'Play')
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

  function pendingCard(word) {
    const card = document.createElement('article')
    card.className = 'made-card pending'
    card.setAttribute('aria-busy', 'true')
    const title = document.createElement('p')
    title.textContent = `Making a card for “${word}”…`
    const bar = document.createElement('div')
    bar.className = 'shimmer'
    card.append(title, bar)
    return card
  }

  function renderCard(element, data) {
    const fragment = $('card-template').content.cloneNode(true)
    const card = fragment.querySelector('.made-card')
    const image = card.querySelector('img')
    if (data.img_url) { image.src = data.img_url; image.hidden = false }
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
      data.scene_word_audio ? 'The word’s audio is from the video.' : '',
      data.image_error ? `No picture: ${data.image_error}` : '',
      data.audio_error ? `No audio: ${data.audio_error}` : ''
    ].filter(Boolean)
    const note = card.querySelector('.card-note')
    note.textContent = notes.join(' ')
    note.hidden = !notes.length

    const buttons = card.querySelectorAll('button.card-add, button.card-discard')
    const busy = on => buttons.forEach(button => { button.disabled = on })
    const done = () => { card.remove(); count(-1) }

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
        if (!word || !meaning) throw new Error('Both the word and its meaning are needed.')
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
        onCount(open, synced ? `Added “${word}” to ${deck}.` : `Saved “${word}” to ${deck}. It syncs when KelmaSync is available.`)
      } catch (err) {
        note.textContent = err.message || 'Could not add the card.'
        busy(false)
      }
    })
    element.replaceWith(fragment)
  }

  return {
    /** body: what /post_card takes; scene: a promise of the scene, or null. */
    async make(word, body, scene) {
      const placeholder = pendingCard(word)
      list.prepend(placeholder)
      count(1)
      try {
        const captured = scene ? await scene : null
        const response = await kelma().postCard({ ...body, ...(captured ? { scene: captured } : {}) })
        if (!response?.data?.id) throw new Error('Kelma did not return the card.')
        renderCard(placeholder, response.data)
        return response.data
      } catch (err) {
        placeholder.classList.remove('pending')
        placeholder.removeAttribute('aria-busy')
        placeholder.replaceChildren()
        const message = document.createElement('p')
        message.className = 'error'
        message.textContent = `“${word}”: ${err.message || 'the card could not be made.'}`
        const dismiss = document.createElement('button')
        dismiss.type = 'button'
        dismiss.className = 'quiet align-start'
        dismiss.textContent = 'Dismiss'
        dismiss.addEventListener('click', () => { placeholder.remove(); count(-1) })
        placeholder.append(message, dismiss)
        throw err
      }
    },
    clear() {
      player?.pause()
      list.replaceChildren()
      open = 0
      count(0)
    }
  }
}
