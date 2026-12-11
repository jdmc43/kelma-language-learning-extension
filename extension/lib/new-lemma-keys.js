// From kelma.tech (anki_ai_frontend src/utils/newLemmaKeys.js); keep the rule the same.
// Which words get the new-lemma dot: one rule for kelma.tech (the subtitles, the
// reader, the Card Maker page, the Media Helper's line and page overlay) and the
// Immersion app (the subtitles, the reader). Keep this file byte-identical in:
//   anki_ai_frontend  src/utils/newLemmaKeys.js
//   kelma-immersion   src/utils/newLemmaKeys.js
//
// The server gives each word of a video or text its lemma and whether the
// learner has it (/user/progress/lemmas: a card for it, a word marked or known,
// a form of one). What the learner has on screen counts at once, before the
// server hears of it: a word with a state of its own (new, learning, young,
// mature or ignored) is theirs, and so is every other word of its lemma, so a
// card just made for "Kaffee" takes the dot off "Kaffees" too.

/**
 * @param {Map<string, { lemma?: string, added?: boolean, known?: boolean }>} marks word key → its lemma
 * @param {(key: string) => string | null | undefined} stateOf the word's state on screen ('' or null: none)
 * @returns {Set<string>} the word keys that get the dot
 */
export function newLemmaKeys(marks, stateOf) {
  const theirs = new Set()
  for (const [key, mark] of marks || []) {
    if ((mark?.added ?? mark?.known) !== false || stateOf(key)) theirs.add(mark?.lemma || key)
  }
  const dotted = new Set()
  for (const [key, mark] of marks || []) {
    if (!theirs.has(mark?.lemma || key) && !stateOf(key)) dotted.add(key)
  }
  return dotted
}

/**
 * Whether a word on screen gets the dot: a single word (not part of a phrase)
 * without a state, among newLemmaKeys.
 * @param {{ key?: string, state?: string | null, phraseKey?: string | null }} segment
 * @param {Set<string> | null | undefined} keys newLemmaKeys(...)
 */
export function isNewLemma(segment, keys) {
  return Boolean(segment?.key) && !segment.phraseKey && !segment.state && Boolean(keys?.has(segment.key))
}
