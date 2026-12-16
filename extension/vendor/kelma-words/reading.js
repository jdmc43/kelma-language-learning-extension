// A line or a word of a language not written in Latin letters, in Latin letters: the same in every app (subtitles,
// the reader, Kelma Review's words).
//   romanizeText('Ich', 'de') → null parts (Latin already); romanizeText('我们走吧', 'zh', net) →
//   { parts: [{ text: '我们', word: true, roman: 'wǒmen' }, …], line: 'wǒmen zǒu ba' }
// A word's romanization, in order:
//   - the net's reading of it (Chinese, Cantonese, Japanese, Hebrew, Persian, Urdu, Thai: their dictionaries);
//     Hebrew: a word with one to three prefixes in front (ו ה ב כ ל מ ש) read with them (שאני she-aní);
//   - Arabic: its likeliest word's vowelled spelling (the net), by the rules; a conjunction or preposition in front
//     (و ف ب ل ك س) romanized with it;
//   - Darija: its word's spelling in the Darija Open Dataset's Latin letters, else as Arabic;
//   - the rules (romanize.mjs: Cyrillic, Greek, Korean, the Indic scripts, Japanese kana…);
//   - none (null): the app shows the word as written.
import { romanize, romanizationsOf, RULE_LANGUAGES } from './romanize.js'
import { lexiconCode } from './languages.js'
import { spacedParts } from './segment.js'
import { hasMarks } from './arabic-spelling.js'
import { arabicKey } from './keys.js'

/** Languages romanized from their net's readings (a word the net doesn't know: by rules where there are some). */
export const READING_LANGUAGES = Object.freeze(['zh', 'yue', 'ja', 'he', 'fa', 'ur', 'th'])
/** Every language a word can be romanized in. */
export const ROMAN_LANGUAGES = Object.freeze([...new Set([...RULE_LANGUAGES, ...READING_LANGUAGES])])

// Kelma's names for the languages romanized by rules alone (no net).
const RULE_NAMES = {
  korean: 'ko', hindi: 'hi', marathi: 'mr', nepali: 'ne', bengali: 'bn', bangla: 'bn', tamil: 'ta', telugu: 'te',
  'classical greek': 'grc', 'ancient greek': 'grc', bulgarian: 'bg', serbian: 'sr', macedonian: 'mk',
  belarusian: 'be', kazakh: 'kk', georgian: 'ka', armenian: 'hy'
}

/** The romanization code for a Kelma language ("Chinese", "Arabic" + "Moroccan", "Korean", "ko"), or ''. */
export function romanizationCode(language, dialect = '') {
  const name = String(language || '').trim().toLowerCase()
  if (ROMAN_LANGUAGES.includes(name)) return name
  if (RULE_NAMES[name]) return RULE_NAMES[name]
  const code = lexiconCode(language, dialect)
  if (ROMAN_LANGUAGES.includes(code)) return code
  const prefix = Object.keys(RULE_NAMES).find((key) => name.startsWith(key))
  return prefix ? RULE_NAMES[prefix] : ''
}

const LATIN_ONLY = /^[\p{Script=Latin}\p{N}\p{P}\p{S}\p{Zs}\p{M}]*$/u

// Hebrew's one-letter prefixes (and, the, in, as, to, from, that), up to three in front of a word: שאני she-aní.
const HEBREW_PREFIXES = { ו: 've', ה: 'ha', ב: 'be', כ: 'ke', ל: 'le', מ: 'mi', ש: 'she' }

function hebrewReading(text, net) {
  const letters = [...net.keyOf(text)]
  for (let count = 1; count <= 3 && letters.length - count >= 2; count++) {
    const front = letters.slice(0, count)
    if (!front.every((letter) => HEBREW_PREFIXES[letter])) break
    const reading = net.romanOf(letters.slice(count).join(''))
    if (reading) return `${front.map((letter) => HEBREW_PREFIXES[letter]).join('-')}-${reading}`
  }
  return null
}

// Arabic's one-letter proclitics (as keyed) and how each language writes them.
const PROCLITICS = { ar: { و: 'wa-', ف: 'fa-', ب: 'bi-', ل: 'li-', ك: 'ka-', س: 'sa-' }, ary: { و: 'w', ف: 'f', ب: 'b', ل: 'l', ك: 'k' } }

function arabicReading(word, language, net) {
  const hits = net.lookup(word)
  const best = hits[0]
  if (!best) return null
  if (language === 'ary' && best.from === 'ary') {
    const lemma = net.lemma(best.id)
    const spelling = best.spelling || best.lemmaSpelling || best.lemma
    const { headword, forms } = romanizationsOf(lemma, 'ary')
    const own = best.self ? headword : forms.get(spelling)
    if (own && (best.via === '' || best.via === 'alternate')) return own
  }
  const spelling = best.spelling || best.lemmaSpelling
  if (!spelling || !hasMarks(spelling)) return null
  const roman = romanize(spelling, language)
  if (!roman) return null
  if (best.via === '' || best.via === 'alternate') return roman
  // A one-letter conjunction or preposition in front of the word the net found (وكتاب: wa-kitāb).
  if (best.via === 'clitics') {
    const key = arabicKey(word)
    const base = arabicKey(spelling)
    const front = key.length === base.length + 1 && key.endsWith(base) ? PROCLITICS[language]?.[key[0]] : ''
    return front ? front + roman : null
  }
  return null
}

// A word the rules read without the net (Japanese kana), for splitting a line into words that have a reading; one
// function per language, so a net keeps one segmenter for it.
const ruleReadable = new Map()
const readableBy = (language) => {
  if (!ruleReadable.has(language)) ruleReadable.set(language, (key) => Boolean(romanize(key, language)))
  return ruleReadable.get(language)
}

/** A word in Latin letters, or null (Latin already; or no reading: show it as written). */
export function romanizeWord(word, language, net = null) {
  const text = String(word ?? '').trim()
  if (!text || LATIN_ONLY.test(text)) return null
  // Thai's ๆ: the word said twice (จริงๆ jing-jing).
  if (language === 'th' && text.length > 1 && text.endsWith('ๆ')) {
    const once = romanizeWord(text.slice(0, -1), language, net)
    return once ? `${once}-${once}` : null
  }
  if (net && READING_LANGUAGES.includes(language)) {
    const reading = net.romanOf(text) || (language === 'he' ? hebrewReading(text, net) : null)
    if (reading) return reading
    // A run the net splits (a clause of Chinese written without spaces): its words' readings.
    if (net.unspaced) {
      const parts = net.segment(text, readableBy(language)).filter((part) => part.word)
      if (parts.length > 1) {
        const romans = parts.map((part) => net.romanOf(part.text) || romanize(part.text, language))
        if (romans.every(Boolean)) return romans.reduce((line, roman, index) => line + (index && !net.joins?.(parts[index].text) ? ' ' : '') + roman, '')
      }
    }
  }
  if (net && (language === 'ar' || language === 'ary') && !hasMarks(text)) {
    const reading = arabicReading(text, language, net)
    if (reading) return reading
  }
  return romanize(text, language)
}

// Punctuation of the unspaced scripts, in a romanized line.
const PUNCTUATION = { '，': ',', '。': '.', '！': '!', '？': '?', '、': ',', '：': ':', '；': ';', '「': '"', '」': '"', '『': '"', '』': '"', '（': '(', '）': ')', '…': '…', '～': '~', '·': ' ', '・': ' ', '　': ' ', '؟': '?', '،': ',', '؛': ';', '۔': '.' }

/**
 * A line's parts ({ text, word, roman }) and the line in Latin letters (a word without a reading as written).
 * @param {{ segment?: Function, romanOf?: Function, unspaced?: boolean } | null} net the language's loaded net
 */
export function romanizeText(text, language, net = null) {
  const value = String(text ?? '')
  const parts = (net ? net.segment(value, readableBy(language)) : spacedParts(value)).map((part) => ({ ...part, roman: part.word ? romanizeWord(part.text, language, net) : null }))
  let line = ''
  for (const part of parts) {
    if (!part.word) {
      line += [...part.text].map((char) => PUNCTUATION[char] ?? char).join('')
      continue
    }
    const shown = part.roman || part.text
    // The words of an unspaced language apart in Latin letters; an ending joined to its word (yomimashita).
    if (line && /[\p{L}\p{N}]$/u.test(line) && net?.unspaced && !(part.roman && net.joins?.(part.text))) line += ' '
    line += shown
  }
  return { parts, line: line.replace(/ ([,.!?:;)])/g, '$1').replace(/([,.!?:;])(?=\p{L})/gu, '$1 ').replace(/\s{2,}/g, ' ').trim() }
}

/** A word list's romanizations: { word: roman } (the words that have one), for an app that asks for a line's. */
export function romanizeWords(words, language, net = null) {
  const out = {}
  for (const word of words || []) {
    const roman = romanizeWord(word, language, net)
    if (roman) out[word] = roman
  }
  return out
}
