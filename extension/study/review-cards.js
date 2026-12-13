// Cards made from the learner's own sources (KelmaConnect, or their own sync
// server), reviewed in kelma.tech's Card Maker (card-maker-view.js) as Kelma's are:
// Make card fills one in — the meaning, the line and its translation, the
// reading, the scene's picture and the line's own audio — and it waits in Active
// to be flipped, edited, redone, rejected or accepted. Accepted cards are listed
// in Inserted (this session's). Typed words have kelma.tech's prompt: this
// card's dialect (with the learner's OpenRouter key, the meaning is asked for in
// it, and its pronunciation guide written), translations (Auto On/Off).
import { showAlert } from '../lib/panel-dialog.js'
import { cardTimeline, createCardMakerView, kelmaNow } from './card-maker-view.js'

const QUEUES = [{ value: 'active', label: 'Active' }, { value: 'inserted', label: 'Inserted' }]
const MIME = { wav: 'audio/wav', mp3: 'audio/mpeg', ogg: 'audio/ogg', webm: 'audio/webm', mp4: 'video/mp4', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }
/** A file ({ data, ext }) to show or play in the panel. */
export const fileUrl = file => (file?.data ? `data:${MIME[file.ext] || 'application/octet-stream'};base64,${file.data}` : '')
const wavUrl = fileUrl
/** A card's files, played and shown in the Card Maker. */
export function shownMedia(files = {}) {
  return {
    img_url: fileUrl(files.image),
    audio: {
      frontWordUrl: fileUrl(files.frontWord), backWordUrl: fileUrl(files.backWord),
      sentenceUrls: (files.sentences || []).map(fileUrl), sceneFrameUrl: fileUrl(files.sceneFrame)
    }
  }
}

/**
 * values ({ word, sentence, meaning, translation, reading, notes, dialectWord, dialect,
 * dialectMode, pronunciationGuide }) as kelma.tech's card; its files are on .files.
 */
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
    dialect_primary: values.dialectMode === true && Boolean(values.dialect),
    pronunciation_guide: values.dialectMode === true ? String(values.pronunciationGuide || '') : '',
    img_url: media.picture ? `data:image/jpeg;base64,${media.picture.data}` : '',
    image_source: media.picture ? 'scene' : '',
    // The line's own audio plays from its sentence (the first): kelma.tech's scene audio.
    audio: media.audio ? { sentenceUrls: [wavUrl(media.audio)], ...(word ? {} : { frontWordUrl: '', backWordUrl: wavUrl(media.audio) }) } : {},
    // (As a note: the scene's frame is the card's picture, with the answer.)
    files: { image: media.picture || null, sentences: word && media.audio ? [media.audio] : [], backWord: !word && media.audio ? media.audio : null }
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

/**
 * add(values, captured) → { noteId? }; addLabel() / addedTitle() / failedTitle(): what adding
 * is called (Kelma Review or Anki, or the learner's sync server); dialect: { guide, localVoice }.
 */
export function createReviewCards({ root, study, add, redo, makeTyped, chips, onCount, onAdded, addLabel, addedTitle, failedTitle, dialect = null, extras = () => [] }) {
  const groups = { active: [], inserted: [] }
  let seq = 0
  const view = createCardMakerView(root, {
    queues: QUEUES,
    cards: queue => groups[queue],
    editable: queue => queue === 'active',
    emptyMessage: queue => (queue === 'inserted' ? 'Cards you add show here.' : 'No cards yet. Tap a word and Make card, or type one below.'),
    uploadingLabel: () => `${addLabel()}…`,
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
      languages: () => ({ from: study().from, to: study().to }),
      placeholder: 'e.g., laufen / to run',
      makeTitle: 'Fills it in from your sources: the meaning, the reading and the translation',
      translations: chips,
      dialect: dialect ? { kelma: dialect.kelma || (() => null), guide: dialect.guide, localVoice: dialect.localVoice, source: dialect.source || (() => null) } : null,
      make: (word, choice) => { view.note({ error: '' }); void open(makeTyped(word, choice)) }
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
    ], () => view.progress(card))
    try {
      const [filled, captured] = await Promise.all([values, scene])
      const { card: written, files, ...plain } = filled
      card.values = plain
      card.captured = captured || null
      card.media = sceneMedia(captured)
      card.wordCard = Boolean(String(plain.word || '').trim())
      // Written in full (Kelma's card writer on the learner's key): its parts and files as they are.
      if (written) Object.assign(card, written, shownMedia(files), { files, wordCard: true })
      else Object.assign(card, asCard(plain, card.media))
      card.id ||= `lle${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
      card.loading = false
      timeline.done()
      return captured
    } catch (err) {
      card.loading = false
      card.generation_error = err.message || 'The card couldn’t be filled in.'
      view.note({ error: card.generation_error })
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
    view.setWord(String(label || ''))
    return fill(card, { values, scene, sceneMedia })
  }

  async function refill(card) {
    const next = redo(valuesOf(card), card)
    if (!next) return
    // (Made again: its words and parts afresh; the scene stays.)
    for (const field of ['english_sentences', 'non_english_sentences', 'forms', 'ipa', 'transliteration', 'grammar_explanation', 'image_attribution', 'audio_attributions', 'files']) delete card[field]
    await fill(card, { values: next.values, scene: Promise.resolve(card.captured), sceneMedia: () => card.media || {} })
  }

  async function accept(card) {
    const values = valuesOf(card)
    if (!String(values.word || values.sentence || '').trim()) { void showAlert({ icon: 'error', title: failedTitle(), text: 'The card needs a word or a line.' }); return }
    card.uploading = true
    view.render()
    const timeline = cardTimeline(card, [{ key: 'upload', label: addLabel() }], () => view.progress(card))
    try {
      const result = await add(values, card.captured, card)
      timeline.done()
      card.uploading = false
      remove(card)
      card.date = kelmaNow()
      card.noteId = result?.noteId ?? null
      groups.inserted.unshift(card)
      onAdded(card)
      view.render()
      void showAlert({ icon: 'success', title: addedTitle() })
    } catch (err) {
      timeline.fail()
      card.uploading = false
      view.render()
      const text = /duplicate/i.test(err.message) ? 'That card is already in the deck (its first field matches). Turn off Refuse duplicates in Settings → Card connection → Tags and duplicates to add it anyway.' : err.message || 'The card couldn’t be added.'
      void showAlert({ icon: 'error', title: failedTitle(), text })
    }
  }

  return {
    open,
    render: () => view.render(),
    get size() { return groups.active.length },
    clear() {
      groups.active.length = 0
      groups.inserted.length = 0
      view.note({ error: '' })
      view.stop()
      count()
      view.render()
    }
  }
}
