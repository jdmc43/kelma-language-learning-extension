// A written word's key: how a net looks words up. It follows Kelma's word keys
// (known-word-keys.js, as Kelma's apps key a learner's words): lower case, NFC,
// without Arabic's optional marks; Arabic and its dialects also fold one word's
// spellings (أ إ آ ٱ → ا, ى → ي, ة → ه). Two additions for dictionary text:
// - Russian and Ukrainian: no stress marks (Wiktionary writes соба́ка, subtitles собака).
// - Every language: a typographic apostrophe is the plain one (aujourd’hui = aujourd'hui).
// - Romanian: ş and ţ with a cedilla (older fonts and most subtitles) are ș and ț.
// - Hebrew (marks): without its optional points and cantillation (כְּלָבִים = כלבים).
// - Persian and Urdu (persian): Arabic's ي ى ك as their ی ک, without the zero-width non-joiner (می‌خواهم = میخواهم).

export const ARABIC_MARKS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED\u0640]/g
const STRESS = /[\u0300\u0301]/g
// Hebrew's points and cantillation marks (not its letters, maqaf, sof pasuq or geresh).
const HEBREW_POINTS = /[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]/g

export function stripArabicMarks(text) {
  return String(text ?? '').replace(ARABIC_MARKS, '')
}

export function arabicKey(word) {
  return stripArabicMarks(String(word ?? '').normalize('NFC'))
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .trim()
}

/**
 * @param {string} word
 * @param {{ arabic?: boolean, stress?: boolean }} [rules] the language's (languages.mjs)
 */
export function wordKey(word, rules = {}) {
  let text = String(word ?? '').normalize('NFC').trim().toLowerCase().replace(/[’ʼ]/g, "'")
  if (rules.stress) text = text.normalize('NFD').replace(STRESS, '').normalize('NFC')
  if (rules.romanian) text = text.replace(/ş/g, 'ș').replace(/ţ/g, 'ț')
  if (rules.marks) text = text.replace(HEBREW_POINTS, '')
  if (rules.persian) text = text.replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/\u200c/g, '')
  text = stripArabicMarks(text)
  return rules.arabic ? arabicKey(text) : text
}

/** Russian: ё is often written е. The other key a word can be found by, or ''. */
export function alternateKey(key, rules = {}) {
  return rules.stress && key.includes('ё') ? key.replace(/ё/g, 'е') : ''
}

/** A key without any diacritic, for text written without them (Romanian "asa" for "așa"). */
export function foldKey(key) {
  return String(key || '').normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC')
}
