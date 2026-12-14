// Annotated and plain Arabic script: when two spellings are the same word.
// Kelma's word keys leave out the short vowels, shadda and sukun, and fold the hamza's
// seats (أ إ آ → ا): كَتَبَ, كَتَّبَ and كتب share one key. A plain spelling can be any of
// the words its key has; an annotated one says which: its marks and its hamza must agree
// with the word's (a letter that has marks on both sides must have the same marks; a
// hamza written on both sides must sit on the same seat). The last letter's vowels are
// left out: case endings and pausal forms (كِتَابٌ, كِتَاب) don't make another word; its
// shadda counts (أَنْ "that", أَنَّ "to moan").

const MARK = /[\u064B-\u0652\u0670]/u            // tanween, fatha, damma, kasra, shadda, sukun, dagger alef
const OTHER_MARKS = /[\u0610-\u061A\u0653-\u065F\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED]/gu
const SHADDA = '\u0651'
const SPECIFIC = { 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا', 'ى': 'ي', 'ة': 'ه' }

/** A spelling as written, marks kept: NFC, no tatweel, no Quranic marks. */
export const spelling = (text) => String(text ?? '').normalize('NFC').replace(/\u0640/gu, '').replace(OTHER_MARKS, '').trim()

/** Whether a spelling has short vowels, shadda or sukun. */
export const hasMarks = (text) => MARK.test(String(text ?? ''))

/** Letters with their marks: [{ letter, marks }]. */
export function letters(text) {
  const out = []
  for (const char of spelling(text)) {
    if (MARK.test(char)) {
      if (out.length) out[out.length - 1].marks.push(char)
    } else out.push({ letter: char, marks: [] })
  }
  return out
}

/** Whether a spelling says more than its key: marks, or a hamza's seat, ى or ة written. */
export const annotated = (text) => letters(text).some(({ letter, marks }) => marks.length || letter in SPECIFIC)

/**
 * How two spellings of Arabic script compare:
 * 'different' (other letters), 'conflict' (same letters, but marks or a hamza that
 * disagree: two words), 'exact' (the same, the last letter's marks aside), 'compatible'
 * (both annotated, nothing disagrees), 'plain' (one or both without annotation: the
 * letters alone can't tell).
 */
export function compareSpellings(a, b) {
  const x = letters(a)
  const y = letters(b)
  if (x.length !== y.length) return 'different'
  let same = true
  for (let i = 0; i < x.length; i++) {
    const p = x[i]
    const q = y[i]
    if ((SPECIFIC[p.letter] || p.letter) !== (SPECIFIC[q.letter] || q.letter)) return 'different'
    if (p.letter in SPECIFIC && q.letter in SPECIFIC && p.letter !== q.letter) return 'conflict'
    if (p.letter !== q.letter) same = false
    const last = i === x.length - 1
    // A letter's vowel (fatha, damma, kasra, sukun, tanween; not on the last letter) and
    // its shadda. Different vowels: two words. A shadda on one side only: two words if
    // the other side gave that letter a mark (it was annotated, without a shadda);
    // otherwise that side just didn't say (Darija's شرّب marks only the shadda).
    const vowel = (marks) => (last ? '' : [...new Set(marks.filter((mark) => mark !== SHADDA))].sort().join(''))
    const v = vowel(p.marks)
    const w = vowel(q.marks)
    if (v && w && v !== w) return 'conflict'
    const ps = p.marks.includes(SHADDA)
    const qs = q.marks.includes(SHADDA)
    if (ps !== qs && (ps ? q.marks.length : p.marks.length)) return 'conflict'
    if (v !== w || ps !== qs) same = false
  }
  if (!annotated(a) || !annotated(b)) return same && spelling(a) === spelling(b) ? 'exact' : 'plain'
  return same ? 'exact' : 'compatible'
}
