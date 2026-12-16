import { arabicMatcher, isArabicFamily, stripArabicMarks } from './known-word-keys.js'

// A word: letters or digits, with marks, joined by apostrophes or hyphens
// (the same rule as kelma.tech's subtitles, so keys match the learner's list).
// A zero-width non-joiner inside a word (Persian می‌خواهم) keeps it one word.
export const WORD_PATTERN = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’ʼ‐‑\u200c-][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu

export const STATES = Object.freeze(['new', 'learning', 'young', 'mature', 'ignore'])
export const STATE_LABELS = Object.freeze({ new: 'New', learning: 'Learning', young: 'Young', mature: 'Mature', ignore: 'Ignore' })

// Languages written without spaces: the browser splits their words.
const UNSPACED = new Set(['ja', 'zh', 'yue', 'th', 'lo', 'km', 'my'])
const UNSPACED_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
const segmenters = new Map()
/** The code a language is split by (ja, zh, th…), or '' for a language with spaces. */
export function unspacedLanguage(code) {
  const value = String(code || '').toLowerCase().split('-')[0]
  return UNSPACED.has(value) && typeof Intl !== 'undefined' && Intl.Segmenter ? value : ''
}
function segmenter(code) {
  if (!segmenters.has(code)) segmenters.set(code, new Intl.Segmenter(code, { granularity: 'word' }))
  return segmenters.get(code)
}

// Lines written without spaces, split into the words the learner's word list found in them (the Kelma lexicon's
// words, @kelma/words' partsOf), so the panel and the video's line show the words every Kelma app shows.
const splits = new Map()
const SPLITS_KEPT = 5000

/** The word list's split of lines ([line, parts]); only lines written without spaces are kept. */
export function rememberSplits(entries) {
  for (const [line, parts] of entries) {
    if (!parts?.some(part => part.word) || !UNSPACED_SCRIPT.test(line)) continue
    splits.delete(line)
    splits.set(line, parts.map(part => ({ text: part.text, word: Boolean(part.word) })))
  }
  while (splits.size > SPLITS_KEPT) splits.delete(splits.keys().next().value)
}

/** A line's split as the word list found it, or null. */
export const splitOf = line => splits.get(String(line ?? '')) || null

/**
 * The text as words and the text between them: [{ text, word }]. A line written without spaces: the words the
 * word list found in it (rememberSplits), else, with its language's code, runs of its script split into words by
 * the browser.
 */
export function textParts(value, language = '') {
  const split = splitOf(value)
  if (split) return split.map(part => ({ ...part }))
  const code = unspacedLanguage(language)
  const parts = spacedParts(value)
  if (!code) return parts
  const out = []
  for (const part of parts) {
    if (!part.word || !UNSPACED_SCRIPT.test(part.text)) { out.push(part); continue }
    for (const piece of segmenter(code).segment(part.text)) out.push({ text: piece.segment, word: piece.isWordLike !== false && /[\p{L}\p{N}]/u.test(piece.segment) })
  }
  return out
}

function spacedParts(value) {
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
 * The learner's phrases in a line: runs of its words (keys, in order) that are
 * one of their phrases, longest first, as kelma.tech colours them: [[first, last, state]].
 * lookup(joined) gives a phrase's state; languages without spaces join with ''.
 */
export function phraseRuns(keys, lookup, { joinWith = ' ', maxLength = 6 } = {}) {
  const runs = []
  for (let i = 0; i < keys.length; i++) {
    for (let length = Math.min(maxLength, keys.length - i); length >= 2; length--) {
      const state = lookup(keys.slice(i, i + length).join(joinWith))
      if (!state) continue
      runs.push([i, i + length - 1, state])
      i += length - 1
      break
    }
  }
  return runs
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
    const normalized = { ...entry, formOf: wordKey(entry.formOf || rawKey) || key }
    const current = entries.get(key)
    // Two spellings of one key (kelma.tech's mergeKnownWordEntry): the one linked to a card wins.
    entries.set(key, !current ? normalized : linkedCard(current) && !linkedCard(normalized) ? { ...normalized, ...current } : { ...current, ...normalized })
  }
  let arabic = null
  let phrases = new Map() // the learner's phrases (several words): key -> state
  const ownState = key => {
    const entry = entries.get(key)
    const state = entryState(entry)
    if (state || !entry?.formOf || entry.formOf === key) return state
    return entryState(entries.get(entry.formOf))
  }
  const rebuild = () => {
    phrases = new Map()
    for (const key of entries.keys()) {
      if (!key.includes(' ')) continue
      const state = ownState(key)
      if (state) phrases.set(key, state)
    }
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
    /** The learner's phrases: key -> state, and the longest's word count. */
    phrases: () => ({ states: phrases, longest: Math.max(0, ...[...phrases.keys()].map(key => key.split(' ').length)) }),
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
