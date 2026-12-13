// Kelma's cards in kelma.tech's Card Maker (card-maker-view.js) when kelma.tech's
// own Card Maker can't be shown in the panel (kelma-card-maker.js): Make card has
// Kelma write the card (Active, with its progress), then the queues as on
// kelma.tech — Active, Processing, Ready, Inserted — and Accept adds a card to the
// deck as kelma.tech does (the words as edited, then KelmaSync, then the word
// linked to its card, asking first when it tracks another card).
import { chooseAction } from '../lib/panel-dialog.js'
import { cardTimeline, createCardMakerView, kelmaNow } from './card-maker-view.js'

const QUEUES = [
  { value: 'active', label: 'Active' },
  { value: 'processing', label: 'Processing' },
  { value: 'ready', label: 'Ready' },
  { value: 'inserted', label: 'Inserted' }
]
const realCardId = id => { const value = String(id || '').trim(); return Boolean(value && value !== 'manual' && value !== 'upload') }

export function createKelmaCards({ root, kelma, study, onCount, onAdded, status, chips, typedCard }) {
  const groups = { active: [], processing: [], ready: [], inserted: [] }
  let loading = 0
  const prep = card => Object.assign(card, {
    original_english_word: card.english_word, original_non_english_word: card.non_english_word,
    loading: false, uploading: false, progress: null
  })
  const view = createCardMakerView(root, {
    queues: QUEUES,
    cards: queue => groups[queue],
    editable: queue => queue !== 'inserted',
    emptyMessage: () => 'No cards yet. Make a card or switch view mode.',
    actions: {
      queue: queue => { if (queue !== 'active') void load(queue) },
      accept: card => accept(card),
      reject: card => reject(card),
      redo: card => redo(card)
    },
    prompt: {
      deck: () => study().deck,
      chips,
      make: word => { void make(word, typedCard(word), null) }
    }
  })
  const waiting = () => groups.active.filter(card => !card.loading && !card.generation_error).length + groups.ready.length
  const count = message => onCount(waiting(), message)

  async function load(queue) {
    const api = kelma()
    if (!api) return
    const ticket = ++loading
    const route = { processing: api.processingCards, ready: api.readyCards, inserted: api.insertedCards }[queue]
    const list = await route().catch(() => null)
    if (!list || ticket !== loading) return
    groups[queue] = list.filter(card => card?.date || card?.uploaded_at)
      .sort((a, b) => Date.parse(b?.uploaded_at || b?.date || 0) - Date.parse(a?.uploaded_at || a?.date || 0))
      .map(prep)
    view.render()
    count()
  }

  /** body: what /post_card takes; scene: a promise of the scene, or null. */
  async function make(word, body, scene) {
    const card = prep({ tempId: crypto.randomUUID(), english_word: word, date: kelmaNow() })
    card.loading = true
    groups.active.push(card)
    view.show('active', card)
    count()
    const timeline = cardTimeline(card, [
      ...(scene ? [{ key: 'scene', label: 'Taking the scene from the video' }] : []),
      { key: 'text', label: 'Writing translation & examples' },
      { key: 'audio', label: 'Generating audio' },
      { key: 'image', label: 'Finding a free image' }
    ], () => view.render())
    try {
      const captured = scene ? await scene : null
      const response = await kelma().postCard({ ...body, ...(captured ? { scene: captured } : {}) })
      const data = response?.data
      if (!data?.id) throw new Error('Kelma did not return the card.')
      timeline.done()
      Object.assign(card, prep({ ...data }), { loading: false })
      if (data.image_error) status(`Card created without image: ${data.image_error}`)
      else if (data.audio_error) status(`Card created without audio: ${data.audio_error}`)
      return data
    } catch (err) {
      timeline.fail()
      // The card keeps the word (Redo makes it again) and says why it wasn't made.
      Object.assign(card, { loading: false, english_word: word, generation_error: err.message || 'Card generation failed' })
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
      status(err.message || 'Could not reject card.')
    }
  }

  async function accept(card) {
    const api = kelma()
    const { deck, from, to, videoSettings } = study()
    const learningWord = String(card.non_english_word || '').replace(/\s+/g, ' ').trim()
    const baseWord = String(card.english_word || '').replace(/\s+/g, ' ').trim()
    if (!learningWord || !baseWord) { status('Both Learning and Base card words are required.'); return }
    const changed = learningWord !== String(card.original_non_english_word ?? '').trim() || baseWord !== String(card.original_english_word ?? '').trim()
    const willLink = videoSettings?.autoCardLink !== false && Boolean(learningWord && from && to)
    card.uploading = true
    const stages = [
      ...(changed ? [{ key: 'text', label: 'Saving card words' }] : []),
      { key: 'upload', label: 'Uploading to KelmaSync' },
      ...(willLink ? [{ key: 'link', label: 'Linking the word' }] : [])
    ]
    const timeline = cardTimeline(card, stages, () => view.render())
    try {
      if (changed) {
        await api.updateCardWords(card.id, learningWord, baseWord)
        card.original_non_english_word = learningWord
        card.original_english_word = baseWord
      }
      // The word already tracks another card: which one should recognition follow?
      let preference = 'new'
      if (willLink) {
        const known = await api.knownWords(from).catch(() => ({}))
        const key = learningWord.toLocaleLowerCase()
        const entry = known[key] || known[known[key]?.formOf]
        if (realCardId(entry?.cardId)) {
          const choice = await chooseAction({
            title: 'Word already linked',
            detail: `"${learningWord}" already tracks card ${entry.cardId}. Should recognition track that old card or this new uploaded card?`,
            choices: [{ value: 'cancel', label: 'Cancel upload' }, { value: 'old', label: 'Keep old card' }, { value: 'new', label: 'Track new card', primary: true }]
          })
          if (!choice || choice === 'cancel') { timeline.fail(); card.uploading = false; view.render(); return }
          preference = choice
        }
      }
      const result = await api.uploadCard(card.id, deck || card.deck_name)
      if (result?.frontData?.error || result?.backData?.error) throw new Error(`Card upload failed: ${[result.frontData?.error, result.backData?.error].filter(Boolean).join('. ')}`)
      const synced = (result?.uploadedToSync ?? result?.uploadedToAnki) !== false
      const cardId = String(result?.frontData?.result || '')
      timeline.done()
      card.uploading = false
      remove(card)
      groups.inserted.unshift(Object.assign(card, { uploaded_at: kelmaNow() }))
      if (synced && cardId && willLink && preference === 'new') {
        void api.linkCardWord(learningWord, cardId, { from, to, deck, videoSettings }).then(() => onAdded(learningWord), () => {})
      }
      count(synced ? 'Card uploaded!' : (result?.warning || 'Saved to your deck but not uploaded to KelmaSync yet. Try again when sync is available.'))
    } catch (err) {
      timeline.fail()
      card.uploading = false
      view.render()
      status(/not configured|not connected|auth/i.test(String(err.message)) ? 'Saved locally: not uploaded to KelmaSync yet. Try again when sync is available.' : `Upload failed: ${err.message}`)
    }
  }

  return {
    make,
    get queue() { return view.queue },
    async show(queue = 'ready') {
      view.show(queue)
      if (queue !== 'active') await load(queue)
    },
    refresh: () => load(view.queue === 'active' ? 'ready' : view.queue),
    render: () => view.render(),
    relabel: () => view.render(),
    clear() {
      loading++
      for (const queue of Object.keys(groups)) groups[queue] = []
      view.stop()
      view.render()
      count()
    }
  }
}
