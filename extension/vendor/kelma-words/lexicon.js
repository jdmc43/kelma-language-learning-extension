// The lexicon's nets for an app that works words out (the Immersion API, the extension without
// Kelma): each loaded once on first use and kept; a dialect's with its base language's behind it.
// Where the bytes come from is the app's: a file or the GitHub release on a server, jsDelivr and
// the browser's cache in an extension.
//
//   const lexicon = createLexicon({ version, bytesOf: (code) => …gzipped bytes…, gunzip })
//   await lexicon.forLanguage('Arabic', 'Moroccan')   → { code: 'ary', net } (or null: no net yet)
import { loadNet, withBase } from './net.js'
import { LEXICON_LANGUAGES, lexiconCode } from './languages.js'

/** Gzipped bytes → text, with the platform's DecompressionStream (browsers, Node 18+). */
export async function gunzipText(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).text()
}

/**
 * @param {object} input
 * @param {string} input.version
 * @param {(code: string) => Promise<Uint8Array>} input.bytesOf a net's gzipped bytes
 * @param {(bytes: Uint8Array) => Promise<string>|string} [input.gunzip]
 */
export function createLexicon({ version, bytesOf, gunzip = gunzipText }) {
  const loaded = new Map()

  // A language's own net (no fallback).
  function own(code) {
    if (!loaded.has(code)) {
      const loading = Promise.resolve(bytesOf(code)).then(async (bytes) => loadNet(JSON.parse(await gunzip(bytes))))
      loading.catch(() => loaded.delete(code))
      loaded.set(code, loading)
    }
    return loaded.get(code)
  }

  /** The net for a lexicon code, with a dialect's base behind it (null: no such code). */
  async function forCode(code) {
    const entry = LEXICON_LANGUAGES.find((item) => item.code === code)
    if (!entry) return null
    const net = await own(code)
    return entry.base ? withBase(net, await own(entry.base)) : net
  }

  return {
    version,
    forCode,
    /** Whether a Kelma language (and dialect) has a net (nothing is loaded). */
    has: (language, dialect = '') => Boolean(lexiconCode(language, dialect)),
    /** The net for a Kelma language and dialect, or null when there is none yet. */
    async forLanguage(language, dialect = '') {
      const code = lexiconCode(language, dialect)
      return code ? { code, net: await forCode(code) } : null
    }
  }
}
