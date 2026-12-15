// The lexicon's nets for an app that works words out (the Immersion API, the extension without
// Kelma): each loaded once on first use and kept; a dialect's with its base language's behind it.
// With a budget (bytes), the nets used longest ago are let go once the loaded ones would take more
// memory than it, and loaded again when needed (a net takes about NET_MEMORY_FACTOR times its JSON).
// Where the bytes come from is the app's: a file or the GitHub release on a server, jsDelivr and
// the browser's cache in an extension.
//
//   const lexicon = createLexicon({ version, bytesOf: (code) => …gzipped bytes…, gunzip })
//   await lexicon.forLanguage('Arabic', 'Moroccan')   → { code: 'ary', net } (or null: no net yet)
//   await lexicon.romanizer('Japanese')               → { code: 'ja', word, words, text } (or null: Latin letters)
import { loadNet, withBase } from './net.js'
import { LEXICON_LANGUAGES, lexiconCode } from './languages.js'
import { READING_LANGUAGES, romanizationCode, romanizeText, romanizeWord, romanizeWords } from './reading.js'

/** Gzipped bytes → text, with the platform's DecompressionStream (browsers, Node 18+). */
export async function gunzipText(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).text()
}

// A loaded net's memory against its JSON's length: 5–12 times, measured over the lexicon's nets (Node 22, with the
// segmenters of a language written without spaces); the larger, so a budget holds.
export const NET_MEMORY_FACTOR = 13

/**
 * @param {object} input
 * @param {string} input.version
 * @param {(code: string) => Promise<Uint8Array>} input.bytesOf a net's gzipped bytes
 * @param {(bytes: Uint8Array) => Promise<string>|string} [input.gunzip]
 * @param {number} [input.budget] the memory the loaded nets may take, in bytes (estimated; none: every net is kept)
 */
export function createLexicon({ version, bytesOf, gunzip = gunzipText, budget = Infinity }) {
  // code → { loading, size }, the most recently used last.
  const loaded = new Map()

  // Lets go of the nets used longest ago while the loaded ones take more than the budget (never those still
  // loading, nor the ones in use now).
  function trim(keep) {
    let total = 0
    for (const entry of loaded.values()) total += entry.size
    for (const [code, entry] of loaded) {
      if (total <= budget) break
      if (!entry.size || keep.includes(code)) continue
      loaded.delete(code)
      total -= entry.size
    }
  }

  // A language's own net (no fallback).
  function own(code, keep = [code]) {
    let entry = loaded.get(code)
    if (entry) {
      loaded.delete(code)
      loaded.set(code, entry)
      return entry.loading
    }
    entry = { size: 0, loading: null }
    entry.loading = Promise.resolve(bytesOf(code)).then(async (bytes) => {
      const text = await gunzip(bytes)
      const net = loadNet(JSON.parse(text))
      entry.size = text.length * NET_MEMORY_FACTOR
      if (loaded.get(code) === entry) trim(keep)
      return net
    })
    entry.loading.catch(() => {
      if (loaded.get(code) === entry) loaded.delete(code)
    })
    loaded.set(code, entry)
    return entry.loading
  }

  /** The net for a lexicon code, with a dialect's base behind it (null: no such code). */
  async function forCode(code) {
    const entry = LEXICON_LANGUAGES.find((item) => item.code === code)
    if (!entry) return null
    const keep = entry.base ? [code, entry.base] : [code]
    const net = await own(code, keep)
    return entry.base ? withBase(net, await own(entry.base, keep)) : net
  }

  /**
   * A Kelma language's romanizer (reading.mjs): its rules, with its net's readings where they need one (Chinese,
   * Japanese, Hebrew…; Arabic's vowelled spellings). Null: a language written in Latin letters.
   */
  async function romanizer(language, dialect = '') {
    const code = romanizationCode(language, dialect)
    if (!code) return null
    const needsNet = READING_LANGUAGES.includes(code) || code === 'ar' || code === 'ary'
    const net = needsNet && LEXICON_LANGUAGES.some((entry) => entry.code === code) ? await forCode(code) : null
    return {
      code,
      word: (word) => romanizeWord(word, code, net),
      words: (list) => romanizeWords(list, code, net),
      text: (text) => romanizeText(text, code, net)
    }
  }

  return {
    version,
    forCode,
    /** The codes of the nets in memory (and loading), the most recently used last. */
    loadedCodes: () => [...loaded.keys()],
    romanizer,
    /** Whether a Kelma language (and dialect) has a net (nothing is loaded). */
    has: (language, dialect = '') => Boolean(lexiconCode(language, dialect)),
    /** The net for a Kelma language and dialect, or null when there is none yet. */
    async forLanguage(language, dialect = '') {
      const code = lexiconCode(language, dialect)
      return code ? { code, net: await forCode(code) } : null
    }
  }
}
