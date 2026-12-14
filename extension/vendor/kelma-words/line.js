// The words of a line of text, with where each is: runs of letters (and their marks), with an
// apostrophe or a hyphen inside a word kept in it (aujourd'hui, s-a, peut-être). Numbers and
// punctuation are no words. Chinese and Japanese, written without spaces, come later (a
// segmenter).

const WORD = /[\p{L}\p{M}](?:[\p{L}\p{M}\u0640]|['’ʼ\-‐](?=[\p{L}\p{M}]))*/gu

/** @returns {{ text: string, start: number, end: number }[]} */
export function lineWords(line) {
  const out = []
  for (const match of String(line ?? '').matchAll(WORD)) out.push({ text: match[0], start: match.index, end: match.index + match[0].length })
  return out
}
