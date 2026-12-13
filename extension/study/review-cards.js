// Cards made from the learner's own sources (KelmaConnect, or their own sync
// server), reviewed in kelma.tech's Card Maker (card-maker-view.js) as Kelma's are:
// Make card fills one in — the meaning, the line and its translation, the
// reading, the scene's picture and the line's own audio — and it waits in Active
// to be flipped, edited, redone, rejected or accepted. Accepted cards are listed
// in Inserted (this session's).
import { cardTimeline, createCardMakerView, kelmaNow } from './card-maker-view.js'

const QUEUES = [{ value: 'active', label: 'Active' }, { value: 'inserted', label: 'Inserted' }]
const wavUrl = audio => `data:audio/${audio.ext === 'wav' ? 'wav' : audio.ext};base64,${audio.data}`

/** values ({ word, sentence, meaning, translation, reading, notes, dialectWord, dialect }) as kelma.tech's card. */
export function asCard(values = {}, media = {}) {
  const word = String(values.word || '').trim()
  const card = word
    ? {
      non_english_word: word, english_word: String(values.meaning || ''),
      non_english_sentences: values.sentence ? [String(values.sentence)] : [],
      english_sentences: values.translation ? [String(values.translation)] : []
    }
    // A card for a whole line: the line, and its translation.
    : { non_english_word: String(values.sentence || ''), english_word: String(values.translation || ''), non_english_sentences: [], english_sentences: [] }
  return {
    ...card,
    transliteration: String(values.reading || ''),
    grammar_explanation: String(values.grammar || ''),
    dialect_word: String(values.dialectWord || ''),
    dialect: String(values.dialect || ''),
    img_url: media.picture ? `data:image/jpeg;base64,${media.picture.data}` : '',
    image_source: media.picture ? 'scene' : '',
    // The line's own audio plays from its sentence (the first): kelma.tech's scene audio.
    audio: media.audio ? { sentenceUrls: [wavUrl(media.audio)], ...(word ? {} : { frontWordUrl: '', backWordUrl: wavUrl(media.audio) }) } : {}
  }
}

/** The card as reviewed, back into the values a note is made of. */
export function valuesOf(card) {
  const values = { ...card.values }
  if (card.wordCard) {
    values.word = String(card.non_english_word || '').trim()
    values.meaning = String(card.english_word || '').trim()
  } else {
    values.sentence = String(card.non_english_word || '').trim()
    values.translation = String(card.english_word || '').trim()
  }
  return values
}

export function createReviewCards({ root, study, add, redo, makeTyped, chips, onCount, onAdded, status, addLabel, extras = () => [] }) {
  const groups = { active: [], inserted: [] }
  let seq = 0
  const view = createCardMakerView(root, {
    queues: QUEUES,
    cards: queue => groups[queue],
    editable: queue => queue === 'active',
    emptyMessage: queue => (queue === 'inserted' ? 'Cards you add show here.' : 'No cards yet. Tap a word and Make card, or type one below.'),
    extras: (card, queue) => extras(card, queue, {
      values: () => valuesOf(card),
      // (Done with it: out of its queue.)
      drop: () => { const list = groups[queue]; const at = list.indexOf(card); if (at >= 0) list.splice(at, 1); count(); view.render() }
    }),
    actions: {
      accept: card => accept(card),
      reject: card => { remove(card); view.render() },
      redo: card => refill(card)
    },
    prompt: {
      deck: () => study().deck,
      placeholder: 'e.g., laufen',
      chips,
      make: word => { void open(makeTyped(word)) }
    }
  })
  const count = () => onCount(groups.active.length)
  const remove = card => {
    const at = groups.active.indexOf(card)
    if (at >= 0) groups.active.splice(at, 1)
    count()
  }

  // The card fills in as its parts arrive: the meaning, then the scene.
  async function fill(card, { values, scene, sceneMedia }) {
    card.loading = true
    const timeline = cardTimeline(card, [
      { key: 'text', label: 'Finding the meaning and translation' },
      ...(scene ? [{ key: 'scene', label: 'Taking the scene from the video' }] : [])
    ], () => view.render())
    try {
      const [filled, captured] = await Promise.all([values, scene])
      card.values = filled
      card.captured = captured || null
      card.media = sceneMedia(captured)
      card.wordCard = Boolean(String(filled.word || '').trim())
      Object.assign(card, asCard(filled, card.media))
      card.loading = false
      timeline.done()
      return captured
    } catch (err) {
      card.loading = false
      card.generation_error = err.message || 'The card couldn’t be filled in.'
      timeline.fail()
      return null
    } finally {
      view.render()
    }
  }

  async function open({ label, values, scene = null, sceneMedia = () => ({}) }) {
    const card = { tempId: `local-${++seq}`, english_word: String(label || ''), non_english_word: String(label || ''), date: kelmaNow(), visible: true }
    groups.active.push(card)
    count()
    view.show('active', card)
    return fill(card, { values, scene, sceneMedia })
  }

  async function refill(card) {
    const next = redo(valuesOf(card), card)
    if (!next) return
    await fill(card, { values: next.values, scene: Promise.resolve(card.captured), sceneMedia: () => card.media || {} })
  }

  async function accept(card) {
    const values = valuesOf(card)
    if (!String(values.word || values.sentence || '').trim()) { card.generation_error = 'The card needs a word or a line.'; view.render(); return }
    card.uploading = true
    card.generation_error = ''
    const timeline = cardTimeline(card, [{ key: 'upload', label: addLabel() }], () => view.render())
    try {
      const result = await add(values, card.captured)
      timeline.done()
      card.uploading = false
      remove(card)
      card.date = kelmaNow()
      card.noteId = result?.noteId ?? null
      groups.inserted.unshift(card)
      onAdded(card)
      status('Card added!')
    } catch (err) {
      timeline.fail()
      card.uploading = false
      card.generation_error = /duplicate/i.test(err.message) ? 'That card is already in the deck (its first field matches). Turn off Refuse duplicates in Settings → Cards to add it anyway.' : err.message || 'The card couldn’t be added.'
    }
    view.render()
  }

  return {
    open,
    render: () => view.render(),
    get size() { return groups.active.length },
    clear() {
      groups.active.length = 0
      groups.inserted.length = 0
      view.stop()
      count()
      view.render()
    }
  }
}
