// The words of a line of text, with where each is: runs of letters (and their marks), with an
// apostrophe or a hyphen inside a word kept in it (aujourd'hui, s-a, peut-être). Numbers and
// punctuation are no words. A language written without spaces (Chinese, Japanese, Thai) is split
// by its net's words (net.segment).

// (A zero-width non-joiner inside a word, Persian می‌خواهم, keeps it one word.)
const WORD = /[\p{L}\p{M}](?:[\p{L}\p{M}\u0640]|['’ʼ\-‐\u200c](?=[\p{L}\p{M}]))*/gu

/** A line as parts in order, [{ text, word }]: its words where they are, and what lies between them. */
export function lineParts(line, words) {
  const text = String(line ?? '')
  const parts = []
  let at = 0
  for (const { start, end } of [...words].sort((a, b) => a.start - b.start)) {
    if (start < at || end > text.length) continue
    if (start > at) parts.push({ text: text.slice(at, start), word: false })
    parts.push({ text: text.slice(start, end), word: true })
    at = end
  }
  if (at < text.length) parts.push({ text: text.slice(at), word: false })
  return parts
}

/** Whether a text is written in a script without spaces between words (Chinese, Japanese, Thai…). */
export const isUnspaced = (text) => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u.test(String(text ?? ''))

/**
 * @param {string} line
 * @param {{ unspaced?: boolean, segment?: Function } | null} [net] the language's loaded net
 * @returns {{ text: string, start: number, end: number }[]}
 */
export function lineWords(line, net = null) {
  const text = String(line ?? '')
  const out = []
  if (net?.unspaced && net.segment) {
    let at = 0
    for (const part of net.segment(text)) {
      if (part.word && /\p{L}/u.test(part.text)) out.push({ text: part.text, start: at, end: at + part.text.length })
      at += part.text.length
    }
    return out
  }
  for (const match of text.matchAll(WORD)) out.push({ text: match[0], start: match.index, end: match.index + match[0].length })
  return out
}
