// Kelma's cards in kelma.tech's Card Maker (card-maker-view.js) when kelma.tech's
// own Card Maker can't be shown in the panel (kelma-card-maker.js), doing what
// kelma.tech's PostCard does: Make card has Kelma write the card (Active, with
// its progress; a plan's limit, an error or the free plan's cards left shown
// under it); the queues — Active, Processing, Ready, Inserted; another picture
// and the word's audio; and Accept adds a card as kelma.tech does (the words as
// edited, then KelmaSync — or the deck, when sync isn't set up — then the word
// linked to its card, asking first when it tracks another card).
import { kelmaStorageFull } from '../lib/kelma-api.js'
import { chooseAction, showAlert } from '../lib/panel-dialog.js'
import { cardTimeline, createCardMakerView, kelmaNow, reviewedCardWords, reviewedCardWordsChanged } from './card-maker-view.js'
import { createCardImageBrowser } from './card-image-browser.js'
import { createWordAudioDialog } from './word-audio-dialog.js'

const QUEUES = [
  { value: 'active', label: 'Active' },
  { value: 'processing', label: 'Processing' },
  { value: 'ready', label: 'Ready' },
  { value: 'inserted', label: 'Inserted' }
]
// The progress of adding a card runs to 90 % until it's done (kelma.tech's useCardProgress).
const RUNNING_CAP = 90

// kelma.tech's api/cardReview.js: the word's key, and a card it already tracks.
function knownWordKey(text) {
  return String(text || '').trim().replace(/\s+/g, ' ').split(' ')
    .map(part => part.toLowerCase().replace(/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu, ''))
    .filter(Boolean).join(' ')
}
const realCardId = id => { const value = String(id || '').trim(); return Boolean(value && value !== 'manual' && value !== 'upload') }
export function existingKnownWordLink(word, knownWords) {
  const key = knownWordKey(word)
  if (!key) return null
  const direct = knownWords[key]
  const rootKey = direct?.formOf && knownWords[direct.formOf] ? direct.formOf : key
  const candidates = [[key, direct], [rootKey, knownWords[rootKey]], ...Object.entries(knownWords).filter(([, entry]) => knownWordKey(entry?.formOf) === rootKey)]
  const seen = new Set()
  for (const [candidateKey, entry] of candidates) {
    if (!entry || seen.has(candidateKey)) continue
    seen.add(candidateKey)
    if (realCardId(entry.cardId)) return { key: candidateKey, rootKey, cardId: String(entry.cardId), status: entry.learnStatus || '', meaning: entry.meaning || '' }
  }
  return null
}

/**
 * kelma(): Kelma's API; study(): { deck, from, to, videoSettings }; syncAvailable():
 * KelmaSync is set up; dialect(): the video's { name, mode } (the prompt's dialect is
 * then the video's); typedCard(word): what /post_card takes for a word typed in;
 * onAddedWords({ words, cardId, … }): words that got a card (coloured).
 */
export function createKelmaCards({ root, kelma, study, syncAvailable = () => true, connect = () => false, addToConnect = null, dialect = () => ({}), onCount, onAddedWords, chips, typedCard }) {
  const groups = { active: [], processing: [], ready: [], inserted: [] }
  let loading = 0
  let lastDeck = ''
  const prep = card => Object.assign(card, {
    original_english_word: card.english_word, original_non_english_word: card.non_english_word,
    visible: true, loading: false, uploading: false, swappingImage: false, progress: null
  })
  const timeline = (card, stages) => cardTimeline(card, stages, () => view.progress(card))
  const images = createCardImageBrowser({ api: kelma, changed: () => view.render(), timeline })
  const wordAudio = createWordAudioDialog({ api: kelma, changed: () => view.render() })
  const view = createCardMakerView(root, {
    queues: QUEUES,
    cards: queue => groups[queue],
    editable: queue => queue !== 'inserted',
    emptyMessage: () => 'No cards yet. Make a card or switch view mode.',
    uploadingLabel: () => (connect() ? 'Adding to Kelma Review or Anki…' : syncAvailable() ? 'Uploading to KelmaSync…' : 'Saving to deck…'),
    actions: {
      queue: queue => { if (queue !== 'active') void load(queue) },
      accept: card => accept(card),
      reject: card => reject(card),
      redo: card => redo(card),
      swapImage: card => images.show(card),
      chooseWordAudio: card => wordAudio.show(card)
    },
    prompt: {
      deck: () => study().deck,
      languages: () => ({ from: study().from, to: study().to }),
      makeTitle: 'Uses the best cached image or a free stock photo',
      translations: chips,
      translationKey: () => String(dialect()?.mode === true),
      dialect: {
        kelma,
        source: () => (dialect()?.name ? { dialect: dialect().name, mode: dialect().mode === true } : null)
      },
      make: (word, { dialect: fromDialect, mode, guide }) => {
        void make(word, { ...typedCard(word), fromDialect, dialectMode: mode, pronunciationGuide: guide }, null).catch(() => {})
      }
    }
  })
  const waiting = () => groups.active.filter(card => !card.loading && !card.generation_error).length + groups.ready.length
  const count = () => onCount(waiting())

  async function load(queue) {
    const api = kelma()
    if (!api) return
    const ticket = ++loading
    view.setLoading(true)
    const route = { processing: api.processingCards, ready: api.readyCards, inserted: api.insertedCards }[queue]
    const list = await route().catch(() => null)
    if (ticket !== loading) return
    view.setLoading(false)
    if (!list) return
    groups[queue] = list.filter(card => card?.date).sort((a, b) => new Date(b.date) - new Date(a.date)).map(prep)
    view.render()
    count()
  }

  /** body: what /post_card takes; scene: a promise of the scene, or null. */
  async function make(word, body, scene) {
    view.note({ error: '', limit: '' })
    const { deck, from, to } = study()
    if (!deck) { view.note({ error: 'Select a deck.' }); throw new Error('Select a deck.') }
    if (!from || !to) { view.note({ error: 'Select languages.' }); throw new Error('Select languages.') }
    const card = prep({ tempId: crypto.randomUUID(), english_word: word, date: kelmaNow() })
    card.loading = true
    groups.active.push(card)
    view.show('active', card)
    count()
    const progress = timeline(card, [
      ...(scene ? [{ key: 'scene', label: 'Taking the scene from the video' }] : []),
      { key: 'text', label: 'Writing translation & examples' },
      { key: 'audio', label: 'Generating audio' },
      { key: 'image', label: 'Finding a free image' }
    ])
    try {
      const captured = scene ? await Promise.resolve(scene).catch(() => null) : null
      const response = await kelma().postCard({ ...body, ...(captured ? { scene: captured } : {}) })
      const data = response?.data
      if (!data?.id) throw new Error('Kelma did not return the card.')
      progress.done()
      view.note({ free: data.free_cards || null })
      Object.assign(card, prep({
        ...data, forms: data.forms || [], ipa: data.ipa || '', transliteration: data.transliteration || '',
        dialect_word: data.dialect_word || '', dialect_transliteration: data.dialect_transliteration || '', dialect: data.dialect || '',
        dialect_primary: data.dialect_primary || false, grammar_explanation: data.grammar_explanation || ''
      }), { loading: false })
      // Audio and image are optional: a soft note when either was skipped.
      if (data.image_error) view.note({ error: `Card created without image: ${data.image_error}` })
      else if (data.audio_error) view.note({ error: `Card created without audio: ${data.audio_error}` })
      return data
    } catch (err) {
      progress.fail()
      const message = err.message || 'Card generation failed'
      if (err.limit) view.note({ limit: err.limit.message })
      else view.note({ error: message })
      // The card keeps the word (Redo makes it again) and says why it wasn't made.
      Object.assign(card, { loading: false, english_word: word, generation_error: err.limit?.message || message })
      throw err
    } finally {
      view.render()
      count()
    }
  }

  function redo(card) {
    // As kelma.tech: hidden, and made again from its base meaning, with its dialect hints.
    remove(card)
    void make(card.english_word, {
      ...typedCard(card.english_word),
      fromDialect: card.dialect || '', dialectMode: card.dialect_primary === true,
      dialectWord: card.dialect_word || '', dialectTransliteration: card.dialect_transliteration || '',
      pronunciationGuide: card.pronunciation_guide || ''
    }, null).catch(() => {})
  }

  function remove(card) {
    for (const queue of Object.keys(groups)) {
      const at = groups[queue].indexOf(card)
      if (at >= 0) groups[queue].splice(at, 1)
    }
    view.render()
    count()
  }

  async function reject(card) {
    try {
      if (card.id) await kelma().deleteCard(card.id)
      remove(card)
    } catch (err) {
      view.note({ error: err.message || 'Could not reject card.' })
    }
  }

  async function accept(card) {
    const api = kelma()
    const { from, to, deck, videoSettings } = study()
    const toConnect = connect()
    const setP = (label, step, total, pct) => { card.progress = { label, step, total, pct: Math.min(RUNNING_CAP, pct) }; view.progress(card) }
    const clearP = (delay = 0) => {
      const clear = () => { card.progress = null; view.progress(card) }
      if (delay) setTimeout(clear, delay)
      else clear()
    }
    const words = reviewedCardWords(card)
    const wordEditsPending = reviewedCardWordsChanged(card)
    // Without KelmaSync, the card is saved to the deck for later instead. Kelma
    // Review or Anki on this computer: the card goes there, as Kelma adds it.
    const willUpload = toConnect || (videoSettings?.autoUploadCards !== false && syncAvailable())
    const willLink = willUpload && Boolean(videoSettings?.autoCardLink && words.learningWord)
    const uploadingTo = toConnect ? 'Adding to Kelma Review or Anki' : willUpload ? 'Uploading to KelmaSync' : 'Saving to deck'
    const steps = (willLink ? 2 : 1) + (wordEditsPending ? 1 : 0)
    const step = wordEditsPending ? 2 : 1
    card.uploading = true
    view.render()
    setP(wordEditsPending ? 'Saving card words' : uploadingTo, 1, steps, wordEditsPending ? 15 : (willLink ? 35 : 55))
    try {
      if (!words.learningWord || !words.baseWord) throw new Error('Both Learning and Base card words are required.')
      if (wordEditsPending) {
        const saved = await api.updateCardWords(card.id, words.learningWord, words.baseWord)
        const learning = String(saved?.non_english_word || words.learningWord)
        const base = String(saved?.english_word || words.baseWord)
        Object.assign(card, { non_english_word: learning, english_word: base, original_non_english_word: learning, original_english_word: base })
        setP(uploadingTo, step, steps, willLink ? 35 : 55)
      }
      const linkFrom = from || card.from_language || card.translateFrom || ''
      const linkTo = to || card.to_language || card.translateTo || ''
      let preference = 'new'
      if (willLink && card.non_english_word && linkFrom) {
        setP('Checking word link', step, steps, 25)
        const known = await api.knownWords(linkFrom).catch(() => null)
        const existing = known ? existingKnownWordLink(card.non_english_word, known) : null
        if (existing) {
          const choice = await chooseAction({
            title: 'Word already linked',
            detail: `"${card.non_english_word}" already tracks Anki card ${existing.cardId}. Should recognition track that old card or this new uploaded card?`,
            choices: [{ value: 'cancel', label: 'Cancel upload' }, { value: 'old', label: 'Keep old card' }, { value: 'new', label: 'Track new card', primary: true }]
          })
          if (!choice || choice === 'cancel') { card.uploading = false; clearP(); view.render(); return }
          preference = choice
        }
        setP(uploadingTo, step, steps, willLink ? 40 : 60)
      }
      const cardDeck = card.deck_name || card.deckName || deck
      let cardId = ''
      if (toConnect) {
        // Kelma Review or Anki on this computer: Kelma's card with its audio and pictures;
        // Kelma keeps no copy waiting (it is in the learner's deck now).
        const added = await addToConnect(card)
        cardId = added?.cardId ? String(added.cardId) : ''
        await api.deleteCard(card.id).catch(() => {})
      } else {
        const result = await api.uploadCard(card.id, cardDeck)
        // Saved to the deck but not synced: out of the queue, and why.
        if ((result?.uploadedToSync ?? result?.uploadedToAnki) === false) {
          card.uploading = false
          clearP()
          remove(card)
          groups.inserted.unshift(Object.assign(card, { uploaded_at: kelmaNow() }))
          const full = kelmaStorageFull(result.storageFull)
          await showAlert({
            icon: 'warning',
            title: 'Saved to deck',
            text: full ? `Saved to your deck, but not synced. ${full.text}` : result.warning || 'Saved to your deck but not uploaded to KelmaSync yet. Try again when sync is available.',
            link: full?.plansUrl ? { href: full.plansUrl, label: 'Plans' } : null
          })
          return
        }
        if (result?.frontData?.error || result?.backData?.error) {
          remove(card)
          let text = 'Card upload failed: '
          if (result.frontData?.error) text += `Front: ${result.frontData.error}. `
          if (result.backData?.error) text += `Back: ${result.backData.error}. `
          throw new Error(text)
        }
        cardId = String(result?.frontData?.result || '')
      }
      remove(card)
      groups.inserted.unshift(Object.assign(card, { uploaded_at: kelmaNow() }))
      const shouldLink = videoSettings?.autoCardLink && preference === 'new' && card.non_english_word && linkFrom && linkTo && cardId
      const linked = shouldLink
        ? { words: [{ form: card.non_english_word, description: '', translation: '' }], status: 'new', rootText: card.non_english_word || card.english_word || '', cardId, linkedDeck: cardDeck || '' }
        : null
      // The base link is certain: coloured before any network or model work.
      if (linked) onAddedWords({ ...linked, pending: false })
      const linking = linked ? api.linkCardWord(card.non_english_word, cardId, { from: linkFrom, to: linkTo, deck: cardDeck, videoSettings }) : null
      card.progress = { label: 'Done', step: steps, total: steps, pct: 100 }
      view.progress(card)
      clearP(500)
      card.uploading = false
      void showAlert({ icon: 'success', title: toConnect ? 'Card added!' : 'Card uploaded!' })
      // Linked: the forms the server added with the word get their colour too.
      linking?.then(data => {
        const forms = Array.isArray(data?.addedWords) ? data.addedWords.filter(word => word?.form) : []
        onAddedWords({ ...linked, words: [...linked.words, ...forms], pending: Boolean(data?.formsPending || data?.meaningPending) })
      }, () => {})
    } catch (err) {
      card.uploading = false
      clearP()
      view.render()
      const message = err.message
      if (toConnect) await showAlert({ icon: 'error', title: 'Couldn’t add the card', text: /duplicate/i.test(message) ? 'That card is already in the deck. Turn off Refuse duplicates in Settings → Card connection → Tags and duplicates to add it anyway.' : message })
      else if (/not configured|not connected|auth/i.test(String(message))) await showAlert({ icon: 'warning', title: 'Saved locally', text: 'Not uploaded to KelmaSync yet. Try again when sync is available.' })
      else await showAlert({ icon: 'error', title: 'Upload failed', text: message })
    } finally {
      count()
    }
  }

  return {
    make,
    get queue() { return view.queue },
    async show(queue = 'ready') {
      view.show(queue)
      if (queue !== 'active') await load(queue)
    },
    /** A word from the word panel: under Make card, as kelma.tech's setWordFromSubtitle. */
    setWord: text => view.setWord(text),
    refresh: () => load(view.queue === 'active' ? 'ready' : view.queue),
    render: () => view.render(),
    // (Another deck: its queue again.)
    relabel() {
      view.render()
      const deck = study().deck || ''
      if (deck === lastDeck) return
      lastDeck = deck
      if (view.queue !== 'active') void load(view.queue)
    },
    clear() {
      loading++
      for (const queue of Object.keys(groups)) groups[queue] = []
      view.note({ error: '', limit: '', free: null })
      view.stop()
      view.setLoading(false)
      count()
    }
  }
}
