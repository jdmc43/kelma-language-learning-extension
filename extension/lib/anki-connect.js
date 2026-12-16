// KelmaConnect (Kelma Review's plugin) and AnkiConnect (Anki's add-on) answer
// the same API on this computer, so cards go to either app the way asbplayer and
// Yomitan send them: JSON actions over HTTP, version 6.
// https://github.com/jdmc43/kelma-connect

import { escapeField } from './study-card.js'
import { wordKey } from './words.js'

export const CONNECT_DEFAULT_URL = 'http://127.0.0.1:8765'

export class ConnectError extends Error {
  constructor(message, code = '') {
    super(message)
    this.name = 'ConnectError'
    this.code = code
  }
}

/** An http(s) address for KelmaConnect, or '' (port 8765 when none is given). */
export function normalizeConnectUrl(value) {
  const text = String(value || '').trim()
  if (!text) return ''
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `http://${text}`)
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return ''
    const portGiven = /^[^/]*:\d+$/.test(text.replace(/^[a-z]+:\/\//i, '').split(/[/?#]/)[0])
    if (!portGiven && url.protocol === 'http:') url.port = '8765'
    return `${url.protocol}//${url.host}`
  } catch { return '' }
}

const UNREACHABLE = 'Neither Kelma Review nor Anki is answering. Open Kelma Review with its KelmaConnect plugin, or Anki with AnkiConnect.'

export function createConnect({ url, key = '', fetcher = (...args) => fetch(...args), timeoutMs = 20_000 }) {
  async function invoke(action, params = {}, { wait = timeoutMs, signal } = {}) {
    const timeout = AbortSignal.timeout(wait)
    let response
    try {
      response = await fetcher(url, {
        method: 'POST',
        credentials: 'omit',
        cache: 'no-store',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, version: 6, params, ...(key ? { key } : {}) }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout
      })
    } catch (err) {
      if (signal?.aborted) throw err
      throw new ConnectError(timeout.aborted ? 'Kelma Review or Anki took too long to answer.' : UNREACHABLE, 'unreachable')
    }
    const data = await response.json().catch(() => null)
    if (response.status === 403) throw new ConnectError('Kelma Review or Anki didn’t let this extension in. Answer its question (Allow), then try again.', 'forbidden')
    if (!data || typeof data !== 'object' || !('result' in data)) throw new ConnectError('That address doesn’t answer like KelmaConnect or AnkiConnect.', 'protocol')
    if (data.error) {
      const message = String(data.error)
      throw new ConnectError(message, /may use KelmaConnect|permission|asking whether|not allowed|origin/i.test(message) ? 'permission' : /api key|valid key/i.test(message) ? 'key' : 'action')
    }
    return data.result
  }

  const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size))

  return {
    url,
    invoke,
    /** Asks Kelma Review or Anki to let this extension in (the learner answers there); waits for the answer. */
    async requestPermission() {
      const result = await invoke('requestPermission', {}, { wait: 180_000 })
      if (result?.permission !== 'granted') throw new ConnectError('Kelma Review or Anki didn’t allow this extension. Choose Allow (Yes) when it asks.', 'denied')
      return { requireKey: result.requireApikey === true || result.requireApiKey === true, version: Number(result.version) || 6 }
    },
    version: () => invoke('version'),
    deckNames: () => invoke('deckNames'),
    createDeck: deck => invoke('createDeck', { deck }),
    modelNames: () => invoke('modelNames'),
    modelFieldNames: modelName => invoke('modelFieldNames', { modelName }),
    /** Every note type's fields, in one request: { model: [field…] }. */
    async allFieldNames(modelNames) {
      const results = await invoke('multi', { actions: modelNames.map(modelName => ({ action: 'modelFieldNames', version: 6, params: { modelName } })) }, { wait: 60_000 })
      const out = {}
      modelNames.forEach((name, i) => {
        const item = results?.[i]
        const value = item && typeof item === 'object' && !Array.isArray(item) && 'result' in item ? item.result : item
        if (Array.isArray(value)) out[name] = value
      })
      return out
    },
    createModel: model => invoke('createModel', model),
    addNote: note => invoke('addNote', { note }, { wait: 60_000 }),
    canAddNotesWithErrorDetail: notes => invoke('canAddNotesWithErrorDetail', { notes }),
    findNotes: query => invoke('findNotes', { query }),
    findCards: query => invoke('findCards', { query }, { wait: 60_000 }),
    async notesInfo(notes) {
      const out = []
      for (const part of chunks(notes, 200)) out.push(...await invoke('notesInfo', { notes: part }, { wait: 60_000 }))
      return out
    },
    async cardsInfo(cards) {
      const out = []
      for (const part of chunks(cards, 200)) out.push(...await invoke('cardsInfo', { cards: part }, { wait: 60_000 }))
      return out
    },
    async cardsModTime(cards) {
      const out = []
      for (const part of chunks(cards, 1000)) out.push(...await invoke('cardsModTime', { cards: part }, { wait: 60_000 }))
      return out
    },
    updateNoteFields: (id, fields, media = {}) => invoke('updateNoteFields', { note: { id, fields, ...media } }, { wait: 60_000 }),
    storeMediaFile: (filename, data) => invoke('storeMediaFile', { filename, data }, { wait: 60_000 }),
    guiAddCards: note => invoke('guiAddCards', { note }),
    guiBrowse: query => invoke('guiBrowse', { query }),
    deleteNotes: notes => invoke('deleteNotes', { notes })
  }
}

// ---- What a card holds, and the note type's fields it goes to -------------------------------

/** What Kelma can put on a card, in the order it shows them. */
export const CARD_PARTS = Object.freeze([
  ['sentence', 'The line'],
  ['translation', 'Its translation'],
  ['word', 'The word'],
  ['meaning', 'Meaning'],
  ['reading', 'Reading'],
  ['picture', 'Picture'],
  ['audio', 'Audio of the line'],
  ['source', 'Where it’s from'],
  ['url', 'Link'],
  ['notes', 'Notes']
])
const PART_NAMES = new Set(CARD_PARTS.map(([part]) => part))

// Field names, in several languages' usual note types, and the part each wants.
const GUESSES = [
  ['url', /^(url|link|source ?url|video ?url)$/i],
  ['audio', /(sentence.?audio|audio|sound|clip|^voice)/i],
  ['picture', /(picture|image|screenshot|photo|snapshot|^img)/i],
  ['translation', /(translation|sentence.?(meaning|english|eng|translation)|^english$|^eng$)/i],
  ['sentence', /(sentence|example|context|^line$|^subtitle|^expression$)/i],
  ['reading', /(reading|furigana|kana|romaji|roman|pinyin|transliteration|pronunciation)/i],
  ['meaning', /(meaning|definition|glossary|gloss|^back$|^answer$)/i],
  ['word', /^(word|vocab|vocabulary|term|target|target ?word|front|question|headword|key)/i],
  ['source', /(source|show|title|episode|media)/i],
  ['notes', /(note|grammar|comment|extra|hint)/i]
]

/** The first good guess of a field for each part: { part: fieldName }. */
export function guessFields(fieldNames = []) {
  const mapping = {}
  const taken = new Set()
  for (const [part, pattern] of GUESSES) {
    const field = fieldNames.find(name => !taken.has(name) && pattern.test(String(name).trim()))
    if (field) { mapping[part] = field; taken.add(field) }
  }
  // Two fields only (Basic): the word in front, the rest on the back.
  if (fieldNames.length === 2 && !mapping.sentence) {
    const [front, back] = fieldNames
    return { word: front, meaning: back, sentence: back, picture: back, audio: back }
  }
  return mapping
}

/** A saved mapping, kept to fields the note type has. */
export function cleanMapping(mapping, fieldNames) {
  const fields = new Set(fieldNames)
  const out = {}
  for (const [part, field] of Object.entries(mapping || {})) if (PART_NAMES.has(part) && fields.has(field)) out[part] = field
  return out
}

/** HTML for a text part: escaped, line breaks kept; the word in the line made bold. */
export function partHtml(part, value, { word = '' } = {}) {
  const text = String(value ?? '').trim()
  if (!text) return ''
  if (part === 'url') {
    try {
      const href = new URL(text).href
      return `<a href="${escapeField(href)}">${escapeField(text)}</a>`
    } catch { return escapeField(text) }
  }
  let html = escapeField(text)
  if (part === 'sentence' && word) {
    const needle = escapeField(String(word).trim())
    const at = needle ? html.toLocaleLowerCase().indexOf(needle.toLocaleLowerCase()) : -1
    if (at >= 0) html = `${html.slice(0, at)}<b>${html.slice(at, at + needle.length)}</b>${html.slice(at + needle.length)}`
  }
  return html
}

const safeName = text => String(text || '').normalize('NFKD').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'kelma'

/**
 * AnkiConnect's note from what the card holds: { deckName, modelName, fields,
 * tags, audio, picture, options }. values: { sentence, translation, word,
 * meaning, reading, source, url, notes }; media: { picture: { data, ext },
 * audio: { data, ext } } (base64). Several parts may share a field (one per line).
 */
export function buildNote({ deck, model, mapping, values = {}, media = {}, tags = [], allowDuplicate = false, now = Date.now() }) {
  if (!deck || !model) throw new ConnectError('Choose a deck at the top and a note type in Settings → Card connection.', 'setup')
  const fields = {}
  // Sharing a field (Basic's back): the meaning first, then the line and the rest.
  for (const part of ['word', 'meaning', 'reading', 'sentence', 'translation', 'notes', 'source', 'url']) {
    const field = mapping[part]
    if (!field) continue
    const html = partHtml(part, values[part], { word: values.word })
    if (!html) continue
    fields[field] = fields[field] ? `${fields[field]}<br>${html}` : html
  }
  if (!Object.values(fields).some(Boolean)) throw new ConnectError('The card is empty: map the line or the word to a field in Settings → Card connection → What goes in each field.', 'setup')
  const stem = `kelma-${safeName(values.word || values.sentence)}-${now.toString(36)}`
  const attach = kind => {
    const file = media[kind]
    const field = mapping[kind]
    if (!file?.data || !field) return undefined
    return [{ data: file.data, filename: `${stem}.${file.ext || (kind === 'audio' ? 'wav' : 'jpg')}`, fields: [field] }]
  }
  return {
    deckName: deck,
    modelName: model,
    fields,
    tags: [...new Set(tags.map(tag => String(tag).trim().replace(/\s+/g, '_')).filter(Boolean))],
    ...(attach('audio') ? { audio: attach('audio') } : {}),
    ...(attach('picture') ? { picture: attach('picture') } : {}),
    options: { allowDuplicate, duplicateScope: 'deck', duplicateScopeOptions: { deckName: deck, checkChildren: false } }
  }
}

/** The note added last: the newest change among today's (ids aren't times in Kelma). */
export function latestNote(notes) {
  return [...(notes || [])].sort((a, b) => (Number(b.mod) || 0) - (Number(a.mod) || 0) || (Number(b.noteId) || 0) - (Number(a.noteId) || 0))[0] || null
}

// ---- Word states from the learner's cards (Kelma Review or Anki) -------------------------------------------------

const RANK = { new: 1, learning: 2, young: 3, mature: 4 }

/** A card's state: new, learning (and relearning), else young or mature by its interval. */
export function cardState(card, { matureDays = 21 } = {}) {
  const type = Number(card?.type)
  if (type === 0) return 'new'
  if (type === 1 || type === 3) return 'learning'
  return Number(card?.interval) >= matureDays ? 'mature' : 'young'
}

/** A field's text without HTML, sounds or furigana: "漢字[かんじ]" → "漢字". */
export function fieldText(value) {
  return String(value || '')
    .replace(/\[sound:[^\]]*\]/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<(rt|rp|style|script)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/(\S)\[[^\]\n]*\]/g, '$1')
    .trim()
}

/**
 * The words of the word fields and their best-known card: { key: state }.
 * Suspended cards count as their state unless `suspended` names another.
 */
/** The word in a card's word field: one word or phrase (its first line, its first item), or ''. */
export function fieldWord(card, field) {
  const text = fieldText(card?.fields?.[field]?.value).split('\n')[0].split(/[;,、/]/)[0].trim()
  const key = wordKey(text)
  return key && key.split(' ').length <= 6 ? text : ''
}

/**
 * A card's schedule as KelmaSync's card rows (what @kelma/words' rules read): its phase, interval
 * in days, whether it is suspended, and when it was last reviewed. AnkiConnect's cardsInfo has no
 * review time: the card's last change stands in for it (a review changes it; so do a few edits).
 */
export function cardSchedule(card) {
  const type = Number(card?.type)
  const reviewed = type !== 0 && Number(card?.mod) > 0
  return {
    note: String(card?.note ?? ''),
    card: card?.cardId,
    phase: ['new', 'learning', 'review', 'relearning'][type] || 'new',
    // (A learning card's interval is negative: seconds.)
    scheduledDays: Math.max(0, Number(card?.interval) || 0),
    suspended: Number(card?.queue) === -1,
    lastReview: reviewed ? Number(card.mod) * 1000 : 0
  }
}

export function wordStates(cards, { fields = [], matureDays = 21, suspended = '' } = {}) {
  const out = {}
  for (const card of cards || []) {
    const state = Number(card?.queue) === -1 && suspended ? suspended : cardState(card, { matureDays })
    for (const field of fields) {
      const key = wordKey(fieldWord(card, field))
      if (!key) continue
      if (!out[key] || (RANK[state] || 0) > (RANK[out[key]] || 0)) out[key] = state
    }
  }
  return out
}

/** Anki's search for the cards whose word fields have something, in some decks. */
export function wordQuery(fields, decks = []) {
  const quote = text => `"${String(text).replace(/(["\\])/g, '\\$1')}"`
  const fieldPart = fields.map(field => quote(`${field}:_*`)).join(' OR ')
  const deckPart = decks.map(deck => `deck:${quote(deck)}`).join(' OR ')
  return [fieldPart && `(${fieldPart})`, deckPart && `(${deckPart})`].filter(Boolean).join(' ')
}

// ---- Kelma's own note type, made in one step -------------------------------------------------

export const KELMA_NOTE_TYPE = 'Kelma Sentence'
export function kelmaNoteType() {
  const fields = ['Word', 'Sentence', 'Meaning', 'Translation', 'Reading', 'Picture', 'Audio', 'Source', 'Notes']
  const css = `.card { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; font-size: 22px; line-height: 1.5; text-align: center; color: #17201b; background: #fbfcfb; }
.nightMode .card, .card.nightMode { color: #eef2ef; background: #121614; }
.word { font-size: 1.6em; font-weight: 700; }
.reading { color: #6b7a71; font-size: .8em; }
.sentence { margin: .6em 0; }
.sentence b { color: #2f7d55; }
.translation, .notes, .source { color: #6b7a71; font-size: .8em; }
img { max-width: 100%; border-radius: 8px; margin-top: .6em; }`
  return {
    modelName: KELMA_NOTE_TYPE,
    inOrderFields: fields,
    css,
    isCloze: false,
    cardTemplates: [{
      Name: 'Sentence',
      Front: '<div class="word">{{Word}}</div><div class="sentence">{{Sentence}}</div>{{Audio}}',
      Back: '{{FrontSide}}<hr id=answer><div class="reading">{{Reading}}</div><div class="meaning">{{Meaning}}</div><div class="translation">{{Translation}}</div>{{Picture}}<div class="notes">{{Notes}}</div><div class="source">{{Source}}</div>'
    }]
  }
}
export const KELMA_NOTE_MAPPING = Object.freeze({
  word: 'Word', sentence: 'Sentence', meaning: 'Meaning', translation: 'Translation', reading: 'Reading',
  picture: 'Picture', audio: 'Audio', source: 'Source', url: 'Source', notes: 'Notes'
})
