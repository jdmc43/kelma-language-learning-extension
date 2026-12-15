// Reading a lemma net: which lemmas a written word can be, and a lemma's forms.
//   const net = loadNet(JSON.parse(gunzip(bytes)))
//   net.lookup('Häusern') → [{ lemma: 'Haus', pos: 'noun', tags: ['dative plural'], self: false, … }]
// A word is found as written (its key), else by the language's fallbacks: ё as е
// (Russian), without diacritics (Romanian), without Arabic clitics (Kelma's rules,
// known-word-keys.js), or by the parts of a hyphenated word (Romanian s-a, mi-a).
//
// Every answer says how sure it is (confidence, 0–1): how reliable the source of the
// link is (Wiktionary, the Darija Open Dataset, AI), how the word was found (as written,
// or by a fallback), and, when the word can be several lemmas, how often each is meant
// (their frequency). A dialect's net falls back on its base language's
// (withBase: Darija on Modern Standard Arabic), whose answers count less (the base's
// factor, measured per dialect: see the README).
//
// Arabic script: one key stands for every word its letters can be (علم: عَلِمَ "know",
// عَلَّمَ "teach", عِلْم "science", عَلَم "flag"), each a lemma of its own with its vowelled
// headword (lemmaSpelling) and vowelled forms. An annotated word (marks, or a hamza's seat)
// keeps only the candidates whose spelling agrees (arabic-spelling.mjs): marks says how it
// compared ('exact', 'compatible', 'plain' when one side has no marks, 'conflict').
// sameWord(a, b) says whether two spellings are one word: true, false or 'maybe'.
import { alternateKey, foldKey, wordKey } from './keys.js'
import { arabicBases } from './known-word-keys.js'
import { annotated, compareSpellings, letters } from './arabic-spelling.js'
import { createSegmenter, spacedParts } from './segment.js'

// How often a link from each source is right: Wiktionary; the Darija Open Dataset;
// AI (tables written or transliterated by a model, checked against Wiktionary: 92–93%
// of cells agree). A link with several sources counts as its most reliable one.
export const SOURCE_RELIABILITY = { w: 0.97, d: 0.95, a: 0.9 }
// How a word was found: as written, ё as е, without diacritics, without clitics, by a part.
export const PATH_FACTOR = { '': 1, alternate: 0.97, folded: 0.85, clitics: 0.85, part: 0.75 }
// An annotated word against a candidate's spellings: agreeing marks keep their confidence,
// a candidate written without marks can't confirm them, a conflict counts little (kept
// only when every candidate conflicts: the word's annotation may be unusual).
export const MARKS_FACTOR = { exact: 1, compatible: 1, plain: 0.9, conflict: 0.3 }
const MARKS_ORDER = ['exact', 'compatible', 'plain', 'conflict']
const reliability = (sources) => Math.max(0, ...[...String(sources || 'w')].map((source) => SOURCE_RELIABILITY[source] || 0.8))
const round = (value) => Math.round(value * 100) / 100

// Romanian's clitic pronouns, joined to a verb by a hyphen (s-a, l-am, mi-a, ți-am): the word is the verb.
const ROMANIAN_CLITICS = new Set(['s', 'se', 'm', 'mă', 'ma', 'mi', 't', 'te', 'ți', 'ti', 'l', 'îl', 'il', 'le', 'i', 'îi', 'ii', 'v', 'vă', 'va', 'vi', 'n', 'ne', 'ni', 'o', 'și', 'si', 'lor', 'li'])

export function loadNet(net) {
  const rules = net.rules || {}
  const keyOf = (word) => wordKey(word, rules)
  const lemmas = net.lemmas.map(([word, pos, count, forms, sources, headword], index) => ({ index, word, key: keyOf(word), pos, count, forms, sources, spelling: headword || word }))
  // A lemma's id: the language and its headword (Arabic script: vowelled), with its part of
  // speech when two lemmas share the headword (ar:أَنَّ:conj, ar:أَنَّ:verb).
  const spellingCount = new Map()
  for (const lemma of lemmas) spellingCount.set(lemma.spelling, (spellingCount.get(lemma.spelling) || 0) + 1)
  for (const lemma of lemmas) lemma.id = `${net.language}:${lemma.spelling}${spellingCount.get(lemma.spelling) > 1 ? `:${lemma.pos.split(' ')[0]}` : ''}`
  const byId = new Map(lemmas.map((lemma) => [lemma.id, lemma]))
  // A form's link: its row's sources (third cell) or Wiktionary's.
  const exact = new Map()
  const folded = rules.fold ? new Map() : null
  // A hit: the lemma, the form's tags (null: the lemma itself), the link's reliability,
  // the spellings it has under this key (Arabic: كِتَاب and كِتَابٌ).
  const put = (map, key, lemma, tags, sources, written) => {
    if (!key) return
    const list = map.get(key)
    const had = list && list.find((hit) => hit.lemma === lemma)
    const hit = had ? null : { lemma, tags, reliability: reliability(sources), spellings: rules.arabic ? [written] : null }
    // A key's hits as an array of exactly its size (an empty array's first push reserves 17 slots).
    if (!list) map.set(key, [hit])
    else if (!had) map.set(key, [...list, hit])
    else {
      if (tags && had.tags) had.tags = [...new Set([...had.tags, ...tags])]
      had.reliability = Math.max(had.reliability, reliability(sources))
      if (had.spellings && !had.spellings.includes(written)) had.spellings = [...had.spellings, written]
    }
  }
  // Forms share their tag lists (a few thousand combinations stand for hundreds of thousands of forms).
  const tagLists = new Map()
  for (const lemma of lemmas) {
    for (const row of lemma.forms) {
      if (!Array.isArray(row[1])) continue
      const id = String(row[1])
      if (!tagLists.has(id)) tagLists.set(id, row[1])
      row[1] = tagLists.get(id)
    }
  }
  tagLists.clear()
  for (const lemma of lemmas) {
    put(exact, lemma.key, lemma, null, lemma.sources, lemma.spelling)
    if (folded) put(folded, foldKey(lemma.key), lemma, null, lemma.sources, lemma.spelling)
    for (const [form, tagIds, sources] of lemma.forms) {
      const key = keyOf(form)
      put(exact, key, lemma, key === lemma.key ? null : tagIds, sources || 'w', form)
      if (folded) put(folded, foldKey(key), lemma, tagIds, sources || 'w', form)
    }
  }
  const direct = (key) => exact.get(key) || null
  const viaAlternate = (key) => {
    const alternate = alternateKey(key, rules)
    return (alternate && exact.get(alternate)) || null
  }
  // The word itself as a lemma first, then the lemmas it is a form of, most frequent first.
  // Confidence: the link's reliability × how it was found × (Arabic script) how its
  // marks compare × the lemma's share of the word's candidates (by frequency, smoothed).
  const shape = (hits, key, via, written = '') => {
    let rows = hits.map((hit) => ({ hit, marks: '', factor: 1, spelling: hit.spellings?.[0] || hit.lemma.spelling }))
    if (rules.arabic) {
      const marked = (via === '' || via === 'alternate') && annotated(written)
      rows = rows.map((row) => {
        if (!marked) return { ...row, marks: 'plain', factor: 1 }
        let best = 'conflict'
        let spelling = row.spelling
        for (const candidate of row.hit.spellings) {
          const result = compareSpellings(written, candidate)
          const kind = result === 'different' ? 'conflict' : result
          if (MARKS_ORDER.indexOf(kind) < MARKS_ORDER.indexOf(best)) { best = kind; spelling = candidate }
        }
        return { ...row, marks: best, factor: MARKS_FACTOR[best], spelling }
      })
      if (rows.some((row) => row.marks !== 'conflict')) rows = rows.filter((row) => row.marks !== 'conflict')
    }
    const total = rows.reduce((sum, row) => sum + row.hit.lemma.count + 1, 0)
    return rows
      .map(({ hit: { lemma, tags, reliability: sure }, marks, factor, spelling }) => ({
        id: lemma.id,
        lemma: lemma.word,
        pos: lemma.pos,
        count: lemma.count,
        self: lemma.key === key && tags === null,
        tags: (tags || []).map((id) => net.tags[id]).filter(Boolean),
        via,
        from: net.language,
        ...(rules.arabic ? { lemmaSpelling: lemma.spelling, spelling, marks } : {}),
        confidence: round(sure * PATH_FACTOR[via] * factor * (rows.length > 1 ? (lemma.count + 1) / total : 1))
      }))
      .sort((a, b) => b.confidence - a.confidence || Number(b.self) - Number(a.self) || b.count - a.count)
  }

  // A hyphenated word's parts to look up, the likeliest first: the longer ones; in Romanian, a verb's
  // one-letter form too (s-a: a, of avea), after the parts that aren't clitics.
  const hyphenParts = (key) => {
    const parts = key.split('-').filter(Boolean)
    if (!rules.romanian) return parts.filter((part) => part.length > 1).sort((a, b) => b.length - a.length)
    const verbs = parts.filter((part) => !ROMANIAN_CLITICS.has(part)).sort((a, b) => b.length - a.length)
    return [...verbs, ...parts.filter((part) => part.length > 1 && ROMANIAN_CLITICS.has(part))]
  }

  function lookup(word) {
    const key = keyOf(word)
    if (!key) return []
    let hits = direct(key)
    if (hits) return shape(hits, key, '', word)
    if ((hits = viaAlternate(key))) return shape(hits, key, 'alternate', word)
    if (folded && (hits = folded.get(foldKey(key)))) return shape(hits, key, 'folded')
    if (rules.arabic) {
      for (const base of arabicBases(word).slice(1)) if ((hits = direct(base))) return shape(hits, base, 'clitics')
    }
    if (key.includes('-')) {
      for (const part of hyphenParts(key)) if ((hits = direct(part) || (folded && folded.get(foldKey(part))))) return shape(hits, part, 'part')
    }
    return []
  }

  function formsOf(word) {
    const key = keyOf(word)
    return lemmas.filter((lemma) => lemma.key === key).flatMap((lemma) => lemma.forms.map(([form, tagIds]) => ({ form, tags: tagIds.map((id) => net.tags[id]).filter(Boolean) })))
  }

  /** A lemma by its id: { id, lemma, pos, spelling, count, forms: [{ form, tags }] }, or null. */
  function lemma(id) {
    const found = byId.get(id)
    if (!found) return null
    return { id, lemma: found.word, pos: found.pos, spelling: found.spelling, count: found.count, forms: found.forms.map(([form, tagIds]) => ({ form, tags: tagIds.map((tag) => net.tags[tag]).filter(Boolean) })) }
  }

  // Two spellings, one word? Arabic script compares their marks and hamza; a plain
  // spelling is the same word as an annotated one in the share of its candidates that
  // the annotated one keeps ('maybe' below 0.95, with those candidates).
  function sameWord(a, b) {
    if (keyOf(a) !== keyOf(b)) return { same: false, confidence: 1, why: 'different letters' }
    if (!rules.arabic) return { same: true, confidence: 1, why: 'same key' }
    const compared = compareSpellings(a, b)
    if (compared === 'conflict') return { same: false, confidence: 0.95, why: 'their marks or hamza disagree: two words' }
    if (compared === 'exact') return { same: true, confidence: 1, why: annotated(a) ? 'the same marks' : 'the same letters, neither annotated' }
    // One says less (no marks, or only some): the words it can be, against those the
    // other keeps.
    const detail = (text) => letters(text).reduce((sum, { letter, marks }) => sum + marks.length + (/[أإآٱىة]/u.test(letter) ? 1 : 0), 0)
    const [less, more] = detail(a) <= detail(b) ? [a, b] : [b, a]
    const identity = (hit) => `${hit.lemma}|${hit.lemmaSpelling}|${hit.pos}`
    const all = lookup(less)
    if (!all.length) return { same: 'maybe', confidence: 0.5, why: 'a word the net doesn\'t know' }
    const kept = new Set(lookup(more).filter((hit) => hit.marks !== 'conflict').map(identity))
    const total = all.reduce((sum, hit) => sum + hit.confidence, 0)
    const share = round(all.filter((hit) => kept.has(identity(hit))).reduce((sum, hit) => sum + hit.confidence, 0) / Math.max(total, 1e-9))
    const candidates = [...new Set(all.map((hit) => hit.lemmaSpelling))]
    if (share >= 0.95) return { same: true, confidence: share, why: `"${less}" is almost always this word`, candidates }
    if (share === 0) return { same: false, confidence: 0.8, why: `"${less}" is another word`, candidates }
    return { same: 'maybe', confidence: share, why: `"${less}" can be ${candidates.length} words`, candidates }
  }

  // Readings (Chinese, Japanese, Hebrew…: languages whose letters don't give the sound): key → romanization.
  const roman = net.roman || null
  const romanOf = (word) => (roman && roman[keyOf(word)]) || null
  // A language written without spaces: its lines split by the net's words (lemmas and forms by their counts; the
  // reading table's other words and net.words, words to split by alone, by net.counts, else as rare ones).
  // readable (romanization): only the words it can read, so a word without a reading (大丈夫です) is split into
  // words that have one (大丈夫 です).
  const segmenters = new Map()
  const segment = (text, readable = null) => {
    if (!rules.unspaced) return spacedParts(text)
    if (!segmenters.has(readable)) {
      const words = []
      for (const lemma of lemmas) {
        words.push([lemma.key, lemma.count])
        for (const [form] of lemma.forms) words.push([keyOf(form), lemma.count])
      }
      const counts = net.counts || {}
      for (const key of Object.keys(roman || {})) words.push([key, counts[key] || 0])
      for (const key of net.words || []) words.push([key, counts[key] || 0])
      for (const [key, count] of Object.entries(counts)) words.push([key, count])
      const kept = readable ? words.filter(([key]) => (roman && roman[key]) || readable(key)) : words
      segmenters.set(readable, createSegmenter(kept, keyOf))
    }
    return segmenters.get(readable)(text)
  }

  const joined = new Set(net.joins || [])
  const names = new Set(net.names || [])
  return {
    language: net.language,
    base: net.base || null,
    lemmaCount: lemmas.length,
    /** A frequent name (a person, a place, a brand): no word to learn. */
    isName: (word) => names.has(keyOf(word)),
    lookup,
    formsOf,
    lemma,
    sameWord,
    keyOf,
    /** A word's romanization from the net's readings (null: none; romanize() reads the rule languages). */
    romanOf,
    /**
     * A line's parts in order, { text, word }: split into words by the net where the language has no spaces (by the
     * words `readable(key)` says can be read, besides those the net reads, when given).
     */
    segment,
    unspaced: Boolean(rules.unspaced),
    /** An ending written joined to the word before it in Latin letters (Japanese ました: yomimashita). */
    joins: (word) => joined.has(keyOf(word)),
    /** The word's most likely lemma ('' when the net doesn't know it). */
    lemmaOf: (word) => lookup(word)[0]?.lemma || ''
  }
}


/**
 * A dialect's net with its base language's behind it: a word the dialect's net knows
 * as written is answered from it alone; otherwise the base's answers follow the
 * dialect's own (found by a fallback, if any), their confidence times the base's
 * factor (net.base.confidence: how often a base-language lemma is right for a word of
 * the dialect).
 * @param {ReturnType<typeof loadNet>} dialect
 * @param {ReturnType<typeof loadNet>} base
 */
export function withBase(dialect, base) {
  const factor = dialect.base?.confidence ?? 0.5
  const lookup = (word) => {
    const own = dialect.lookup(word)
    if (own.some((hit) => hit.via === '')) return own
    const seen = new Set(own.map((hit) => hit.lemma))
    const fallback = base.lookup(word)
      .filter((hit) => !seen.has(hit.lemma))
      .map((hit) => ({ ...hit, confidence: round(hit.confidence * factor) }))
    return [...own, ...fallback].sort((a, b) => b.confidence - a.confidence)
  }
  return {
    ...dialect,
    lookup,
    formsOf: (word) => {
      const own = dialect.formsOf(word)
      return own.length ? own : base.formsOf(word)
    },
    lemma: (id) => dialect.lemma(id) || base.lemma(id),
    lemmaOf: (word) => lookup(word)[0]?.lemma || ''
  }
}
