// Splitting a line of a language written without spaces (Chinese, Japanese, Thai) into its words: the split whose
// words are likeliest (each word's share of the language's word counts; a dictionary word without a count is rare,
// a character no word starts with rarer still), found by dynamic programming over the line. Text in other scripts
// (Latin words, digits, punctuation) stays as written.

// The letters of the unspaced scripts (and the marks and signs inside their words: ー 々 〆, Thai's vowel signs).
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}ー々〆〇ヶ]/u
const MARK = /\p{M}/u
// A zero-width non-joiner inside a word (Persian می‌خواهم) keeps it one word.
const WORD = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’ʼ‐‑\u200c-][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu
const UNKNOWN_PENALTY = 12
const KATAKANA = /^[\p{Script=Katakana}ー]+$/u
const KATAKANA_CHAR = /[\p{Script=Katakana}ー]/u

/**
 * @param {Iterable<[string, number]>} words a dictionary: [key, count] (count 0: in the dictionary, never counted)
 * @param {(text: string) => string} keyOf the net's word key
 */
export function createSegmenter(words, keyOf) {
  const weights = new Map()
  let total = 0
  let longest = 1
  for (const [key, count] of words) {
    if (!key) continue
    const length = [...key].length
    if (length > longest) longest = Math.min(length, 16)
    if ((weights.get(key) ?? -1) < count) weights.set(key, count)
  }
  for (const count of weights.values()) total += count
  const logTotal = Math.log(total + weights.size + 1)
  // A word's cost: −log of its share; a dictionary word without a count costs as one counted once.
  const cost = (key) => {
    const count = weights.get(key)
    return count === undefined ? null : logTotal - Math.log(count + 1)
  }

  /** A run of unspaced letters as its likeliest words. */
  function splitRun(run) {
    const chars = [...run]
    const n = chars.length
    const best = new Array(n + 1).fill(Infinity)
    const from = new Array(n + 1).fill(0)
    best[0] = 0
    // Where each katakana run starts: an unknown word in katakana is taken whole, however long.
    const runStart = new Array(n).fill(-1)
    for (let at = 0; at < n; at++) if (KATAKANA_CHAR.test(chars[at])) runStart[at] = at > 0 && runStart[at - 1] >= 0 ? runStart[at - 1] : at
    for (let end = 1; end <= n; end++) {
      const starts = []
      for (let start = Math.max(0, end - longest); start < end; start++) starts.push(start)
      const run = runStart[end - 1]
      if (run >= 0 && run < end - longest) starts.unshift(run)
      for (const start of starts) {
        if (best[start] === Infinity) continue
        // A word doesn't start with a combining mark (Thai's vowel signs belong to the letter before).
        if (MARK.test(chars[start]) && start > 0) continue
        const piece = chars.slice(start, end).join('')
        let price = cost(keyOf(piece))
        if (price === null) {
          // Unknown: one letter (with its marks) at a time; a word in katakana (a name, a loanword) whole.
          const single = end - start === 1 || chars.slice(start + 1, end).every((char) => MARK.test(char))
          const katakana = KATAKANA.test(piece) && (end === n || !KATAKANA_CHAR.test(chars[end])) && (start === 0 || !KATAKANA_CHAR.test(chars[start - 1]))
          if (!single && !katakana) continue
          price = logTotal + UNKNOWN_PENALTY
        }
        if (best[start] + price < best[end]) {
          best[end] = best[start] + price
          from[end] = start
        }
      }
    }
    const out = []
    for (let end = n; end > 0; end = from[end]) out.unshift(chars.slice(from[end], end).join(''))
    // Thai's ๆ repeats the word before it (จริงๆ "really"): one word with it.
    return out.reduce((words, word) => {
      if (word === 'ๆ' && words.length) words[words.length - 1] += word
      else words.push(word)
      return words
    }, [])
  }

  /** A line's parts in order: { text, word } (word: a word to look up; else spaces, punctuation). */
  return function segment(text) {
    const parts = []
    const value = String(text ?? '')
    let at = 0
    const chars = [...value]
    let pending = ''
    const flushOther = () => {
      if (!pending) return
      let cursor = 0
      for (const match of pending.matchAll(WORD)) {
        if (match.index > cursor) parts.push({ text: pending.slice(cursor, match.index), word: false })
        parts.push({ text: match[0], word: true })
        cursor = match.index + match[0].length
      }
      if (cursor < pending.length) parts.push({ text: pending.slice(cursor), word: false })
      pending = ''
    }
    while (at < chars.length) {
      if (UNSPACED.test(chars[at])) {
        flushOther()
        let end = at
        while (end < chars.length && (UNSPACED.test(chars[end]) || MARK.test(chars[end]))) end++
        for (const word of splitRun(chars.slice(at, end).join(''))) parts.push({ text: word, word: true })
        at = end
      } else {
        pending += chars[at]
        at++
      }
    }
    flushOther()
    return parts
  }
}

/** A line's words and what lies between them, for a language written with spaces. */
export function spacedParts(text) {
  const value = String(text ?? '')
  const parts = []
  let cursor = 0
  for (const match of value.matchAll(WORD)) {
    if (match.index > cursor) parts.push({ text: value.slice(cursor, match.index), word: false })
    parts.push({ text: match[0], word: true })
    cursor = match.index + match[0].length
  }
  if (cursor < value.length) parts.push({ text: value.slice(cursor), word: false })
  return parts
}
