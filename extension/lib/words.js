import { arabicMatcher, isArabicFamily, stripArabicMarks } from './known-word-keys.js'

// A word: letters or digits, with marks, joined by apostrophes or hyphens
// (the same rule as kelma.tech's subtitles, so keys match the learner's list).
export const WORD_PATTERN = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’ʼ‐‑-][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu

export const STATES = Object.freeze(['new', 'learning', 'young', 'mature', 'ignore'])
export const STATE_LABELS = Object.freeze({ new: 'New', learning: 'Learning', young: 'Young', mature: 'Mature', ignore: 'Ignore' })

/** The text as words and the text between them: [{ text, word }]. */
export function textParts(value) {
  const text = String(value || '')
  const parts = []
  let cursor = 0
  for (const match of text.matchAll(WORD_PATTERN)) {
    if (match.index > cursor) parts.push({ text: text.slice(cursor, match.index), word: false })
    parts.push({ text: match[0], word: true })
    cursor = match.index + match[0].length
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), word: false })
  return parts
}

/** A selection's words, without punctuation. */
export function cleanSelection(value) {
  return textParts(value).filter(part => part.word).map(part => part.text).join(' ').trim()
}

/** A word's key in the learner's list: lower case, without Arabic's optional marks. */
export function wordKey(value) {
  return stripArabicMarks(cleanSelection(value)).toLocaleLowerCase()
}

export function normalizeState(value) {
  const state = String(value ?? '').trim().toLowerCase()
  if (state === 'known') return 'mature'
  return STATES.includes(state) ? state : null
}

const linkedCard = entry => {
  const id = String(entry?.cardId ?? '').trim()
  return Boolean(id && id !== 'manual' && id !== 'upload')
}

// A linked card's review state wins, unless the learner changed the word since.
export function entryState(entry) {
  const stored = normalizeState(entry?.learnStatus ?? entry?.status)
  if (stored === 'ignore' || !linkedCard(entry)) return stored
  const card = normalizeState(entry?.ankiState)
  if (!card) return stored || 'new'
  const changed = Date.parse(entry?.lastUpdated || '') || 0
  const synced = Date.parse(entry?.ankiSyncedAt || '') || 0
  return stored && changed && synced && changed > synced ? stored : card
}

/**
 * The learner's words in one language: { key: { learnStatus, meaning, formOf, … } }.
 * Lookups follow a form to its headword, and in Arabic, spellings and clitics.
 */
export function createWordList(raw = {}, language = '') {
  const entries = new Map()
  for (const [rawKey, value] of Object.entries(raw || {})) {
    const key = wordKey(rawKey)
    if (!key) continue
    const entry = value && typeof value === 'object' ? value : {}
    entries.set(key, { ...entries.get(key), ...entry, formOf: wordKey(entry.formOf || rawKey) || key })
  }
  let arabic = null
  const ownState = key => {
    const entry = entries.get(key)
    const state = entryState(entry)
    if (state || !entry?.formOf || entry.formOf === key) return state
    return entryState(entries.get(entry.formOf))
  }
  const rebuild = () => {
    if (!isArabicFamily(language)) return
    const states = []
    for (const key of entries.keys()) {
      if (key.includes(' ')) continue
      const state = ownState(key)
      if (state) states.push([key, state])
    }
    arabic = arabicMatcher(states, language)
  }
  rebuild()

  return {
    language,
    stateOf(word) {
      const key = wordKey(word)
      if (!key) return null
      return ownState(key) || arabic?.(key) || null
    },
    /** The entry the meaning is kept on: the headword of a form. */
    headOf(word) {
      const key = wordKey(word)
      const entry = entries.get(key)
      return entry?.formOf && entries.has(entry.formOf) ? entry.formOf : key
    },
    entry: word => entries.get(wordKey(word)) || null,
    set(word, patch) {
      const key = wordKey(word)
      if (!key) return
      if (patch === null) entries.delete(key)
      else entries.set(key, { ...entries.get(key), formOf: entries.get(key)?.formOf || key, ...patch })
      rebuild()
    },
    toJSON: () => Object.fromEntries(entries)
  }
}
