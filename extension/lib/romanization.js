import { languageCode } from './languages.js'
import { storeGet, storeSet } from './store.js'

// Languages written in another script than Latin: Kelma shows how their words
// sound in Latin letters (romanization), on by default.
const NON_LATIN = new Set([
  'ar', 'fa', 'ur', 'ps', 'ckb', 'ug', 'he', 'yi', 'el', 'ru', 'uk', 'be', 'bg', 'mk', 'sr', 'kk', 'ky', 'tg', 'tt', 'mn',
  'hy', 'ka', 'am', 'ti', 'hi', 'mr', 'ne', 'sa', 'bn', 'as', 'pa', 'gu', 'or', 'ta', 'te', 'kn', 'ml', 'si', 'th', 'lo',
  'km', 'my', 'bo', 'dv', 'zh', 'yue', 'ja', 'ko'
])

// Their English names too ("Serbian"), for languages outside Kelma's picker.
const NON_LATIN_NAMES = (() => {
  try {
    const names = new Intl.DisplayNames(['en'], { type: 'language' })
    return new Set([...NON_LATIN].map(code => names.of(code)?.toLowerCase()).filter(Boolean))
  } catch { return new Set() }
})()

export const ROMANIZATION_KEY = 'lle.romanization'
export const usesLatinScript = language =>
  !NON_LATIN.has(languageCode(language)) && !NON_LATIN_NAMES.has(String(language || '').trim().toLowerCase())

// A word worth romanizing has a letter from another script than Latin.
const OTHER_SCRIPT = /(?=\p{L})\P{Script=Latin}/u
export const romanizable = word => OTHER_SCRIPT.test(String(word || ''))

/**
 * The stored choice: on (default) or off, under each word (default) or instead of
 * it, and the languages it's off for (language codes).
 */
export function romanizationPreference(value) {
  const off = Array.isArray(value?.off) ? [...new Set(value.off.map(code => languageCode(code)).filter(Boolean))] : []
  return { on: value?.on !== false, style: value?.style === 'romanized' ? 'romanized' : 'both', off }
}

/** How the line shows romanization for a language: 'off', 'both' (under) or 'romanized' (instead). */
export function romanizationMode(preference, language) {
  if (!preference.on || !language || usesLatinScript(language)) return 'off'
  return preference.off?.includes(languageCode(language)) ? 'off' : preference.style
}

/** kelma.tech's setting (subtitleTransliteration: 'off' | 'romanized' | 'both'), and back. */
export const fromKelmaTransliteration = (value, preference) =>
  (['off', 'romanized', 'both'].includes(value) ? romanizationPreference({ ...preference, on: value !== 'off', style: value === 'off' ? preference.style : value }) : preference)
export const toKelmaTransliteration = preference => (preference.on ? preference.style : 'off')

/** The romanization with the word's capitals: Это → Eto, США → SSHA. */
export function matchCase(original, roman) {
  const text = String(original || '')
  if (!roman || text === text.toLowerCase()) return roman
  if ([...text].length > 1 && text === text.toUpperCase()) return roman.toUpperCase()
  const first = [...text][0]
  return first !== first.toLowerCase() ? roman[0].toUpperCase() + roman.slice(1) : roman
}

// Full-width punctuation reads better between Latin words.
const PUNCTUATION = { '、': ', ', '，': ', ', '。': '. ', '．': '. ', '！': '! ', '？': '? ', '：': ': ', '；': '; ', '「': '“', '」': '”', '『': '“', '』': '”', '（': ' (', '）': ') ', '،': ',', '؛': ';', '؟': '?' }

/** A line in Latin letters, word by word; '' until every word is romanized or given up on. */
export function romanizeLine(parts, romanOf) {
  let out = ''
  let any = false
  for (const part of parts) {
    if (!part.word) { out += [...part.text].map(char => PUNCTUATION[char] ?? char).join(''); continue }
    if (!romanizable(part.text)) { out += part.text; continue }
    const roman = romanOf(part.text)
    if (roman === undefined) return ''
    if (roman) any = true
    const before = out && !/\s$/.test(out) && !/[“(]$/.test(out) ? ' ' : ''
    out += before + (matchCase(part.text, roman) || part.text)
  }
  return any ? out.replace(/\s+/g, ' ').trim() : ''
}

const CACHE_PREFIX = 'lle.roman:'
const CACHE_LIMIT = 20_000
const BATCH = 60
const PAUSE_MS = 30_000

// What a language's words sound like in Latin letters, remembered in this
// browser. `source()` is the current provider, or null when there is none:
// { words(list, language) } romanizes up to 60 words and, for Kelma,
// { all(list, language) } a whole track in one request. Both resolve to
// { word: romanization }.
export function createRomanizer({ source, onUpdate, storage = { get: storeGet, set: storeSet } }) {
  let code = ''
  let language = ''
  let known = new Map()
  let loading = Promise.resolve()
  let generation = 0
  let pausedUntil = 0
  let saveTimer = 0
  const asked = new Set() // requested this session (answered, in flight or unanswered)
  const inFlight = new Set()

  function setLanguage(name) {
    const next = languageCode(name) || String(name || '').trim().toLowerCase()
    if (next === code) { language = name || language; return loading }
    clearTimeout(saveTimer)
    generation++
    code = next
    language = name
    known = new Map()
    asked.clear()
    inFlight.clear()
    pausedUntil = 0
    if (!code || usesLatinScript(name)) { code = ''; loading = Promise.resolve(); return loading }
    const key = CACHE_PREFIX + code
    const ticket = generation
    loading = storage.get(key).then(stored => {
      if (ticket !== generation) return
      for (const [word, roman] of Object.entries(stored?.[key] || {})) {
        if (typeof roman === 'string' && roman) known.set(word, roman)
      }
    }).catch(() => {})
    return loading
  }

  function save() {
    clearTimeout(saveTimer)
    const key = CACHE_PREFIX + code
    saveTimer = setTimeout(() => {
      while (known.size > CACHE_LIMIT) known.delete(known.keys().next().value)
      void storage.set({ [key]: Object.fromEntries(known) }).catch(() => {})
    }, 1500)
  }

  /** The romanization of a key: a string, '' when none came back, undefined while unknown. */
  function lookup(key) {
    if (known.has(key)) return known.get(key)
    return asked.has(key) && !inFlight.has(key) ? '' : undefined
  }

  /** Ask for the keys not known yet; `whole` uses the provider's one-request path. */
  async function request(keys, { whole = false } = {}) {
    await loading
    const provider = source()
    if (!provider || !code || Date.now() < pausedUntil) return {}
    const want = [...new Set(keys)].filter(key => key && romanizable(key) && !known.has(key) && !asked.has(key))
    if (!want.length) return {}
    const wanted = new Set(want)
    for (const key of want) { asked.add(key); inFlight.add(key) }
    const ticket = generation
    const fresh = {}
    try {
      const batches = []
      if (whole && provider.all) batches.push(want)
      else for (let i = 0; i < want.length; i += BATCH) batches.push(want.slice(i, i + BATCH))
      const results = await Promise.all(batches.map(batch => (whole && provider.all ? provider.all(batch, language) : provider.words(batch, language))))
      if (ticket !== generation) return {}
      for (const map of results) {
        for (const [key, value] of Object.entries(map || {})) {
          const roman = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 200) : ''
          if (roman && wanted.has(key)) { known.set(key, roman); fresh[key] = roman }
        }
      }
    } catch (err) {
      if (ticket === generation) {
        for (const key of want) asked.delete(key)
        pausedUntil = Date.now() + PAUSE_MS
      }
      throw err
    } finally {
      if (ticket === generation) for (const key of want) inFlight.delete(key)
    }
    if (Object.keys(fresh).length) save()
    onUpdate?.(fresh, want)
    return fresh
  }

  return {
    setLanguage,
    request,
    lookup,
    /** Ask again for words that got no answer (another account or key). */
    retry() {
      for (const key of [...asked]) if (!inFlight.has(key)) asked.delete(key)
      pausedUntil = 0
    },
    get: key => known.get(key) || '',
    /** The known romanizations among these keys, for the line on the video. */
    pick(keys) {
      const out = {}
      for (const key of keys) if (known.has(key)) out[key] = known.get(key)
      return out
    },
    get language() { return language }
  }
}
