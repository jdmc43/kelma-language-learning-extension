// Where the word panel looks words up, besides Kelma: the learner's own
// dictionaries in Yomitan (through its local API, yomitan-api), Wiktionary
// (English definitions), or a prompt on their OpenRouter key (study-ai.js).
// Each gives dictionary entries: [{ term, reading, glosses, dictionary, frequency, pitch, tags }].

export const LOOKUP_KEY = 'lle.lookup'
export const YOMITAN_DEFAULT_URL = 'http://127.0.0.1:19633'
export const LOOKUP_SOURCES = Object.freeze(['kelma', 'openrouter', 'yomitan', 'wiktionary'])

/** The learner's choice: { source, yomitanUrl, prompt } (the source checked against what's available later). */
export function lookupPreference(raw) {
  const value = raw && typeof raw === 'object' ? raw : {}
  return {
    source: LOOKUP_SOURCES.includes(value.source) ? value.source : '',
    yomitanUrl: typeof value.yomitanUrl === 'string' && value.yomitanUrl.trim() ? value.yomitanUrl.trim() : YOMITAN_DEFAULT_URL,
    prompt: typeof value.prompt === 'string' ? value.prompt.slice(0, 4000) : ''
  }
}

/**
 * The source in use: the one chosen when it can work; else Kelma (account), your
 * OpenRouter key (unlocked), or Wiktionary — open, no account, no AI.
 */
export function activeSource(preference, { kelma = false, openRouter = false } = {}) {
  const chosen = preference?.source
  if (chosen === 'kelma' && !kelma) return openRouter ? 'openrouter' : 'wiktionary'
  return chosen || (kelma ? 'kelma' : openRouter ? 'openrouter' : 'wiktionary')
}

// Arabic writes "and", "the", "with", "your"… onto the word (وقلبك: and your heart):
// the forms a dictionary may have, the word itself first.
const ARABIC_MARKS = /[\u064B-\u0652\u0670\u0640]/g
const ARABIC_PREFIXES = ['وال', 'بال', 'فال', 'كال', 'لل', 'ال', 'و', 'ف', 'ب', 'ل', 'ك', 'س']
const ARABIC_SUFFIXES = ['كما', 'هما', 'كم', 'كن', 'هم', 'هن', 'نا', 'ها', 'ني', 'ك', 'ه', 'ي']
export function lookupForms(word, language) {
  const text = String(word || '').trim()
  if (String(language || '').split('-')[0] !== 'ar') return [text]
  const bare = text.replace(ARABIC_MARKS, '')
  const forms = [text, bare]
  const add = value => { if (value.length >= 2 && !forms.includes(value)) forms.push(value) }
  const unprefixed = [bare, ...ARABIC_PREFIXES.filter(prefix => bare.startsWith(prefix) && bare.length - prefix.length >= 2).map(prefix => bare.slice(prefix.length))]
  for (const stem of unprefixed) {
    add(stem)
    for (const suffix of ARABIC_SUFFIXES) if (stem.endsWith(suffix) && stem.length - suffix.length >= 2) add(stem.slice(0, -suffix.length))
  }
  // (The feminine ending written as ت before a suffix: ساعتك → ساعة.)
  for (const form of [...forms]) if (form.endsWith('ت') && form !== bare) add(`${form.slice(0, -1)}ة`)
  return forms.slice(0, 8)
}

// ---- Yomitan's structured content, as plain lines -------------------------------------------------

const BLOCK = new Set(['div', 'p', 'li', 'ul', 'ol', 'table', 'tr', 'details', 'summary', 'blockquote'])
const SKIP = new Set(['rt', 'rp', 'img', 'style', 'script'])

/** Structured content (Yomitan's dictionary format) as text, blocks on their own lines. */
export function structuredText(node) {
  if (node == null) return ''
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(structuredText).join('')
  if (typeof node !== 'object') return ''
  const tag = String(node.tag || '').toLowerCase()
  if (SKIP.has(tag)) return ''
  if (tag === 'br') return '\n'
  const inner = structuredText(node.content)
  if (tag === 'li') return `\n• ${inner.trim()}\n`
  if (tag === 'td' || tag === 'th') return `${inner} `
  return BLOCK.has(tag) ? `\n${inner}\n` : inner
}

/** A definition's lines: plain strings, text, or structured content. */
export function definitionLines(entries) {
  const lines = []
  for (const entry of Array.isArray(entries) ? entries : [entries]) {
    let text = ''
    if (typeof entry === 'string') text = entry
    else if (entry?.type === 'text') text = entry.text
    else if (entry?.type === 'structured-content') text = structuredText(entry.content)
    for (const line of String(text || '').split('\n')) {
      const clean = line.replace(/\s+/g, ' ').trim()
      if (clean && clean !== '•' && !lines.includes(clean)) lines.push(clean.slice(0, 400))
    }
  }
  return lines
}

/** Yomitan's /termEntries answer, one entry per headword: glosses by dictionary, the best frequency, pitch. */
export function yomitanEntries(answer, { limit = 6 } = {}) {
  const out = []
  const byKey = new Map()
  for (const entry of answer?.dictionaryEntries || []) {
    const head = entry?.headwords?.[0]
    if (!head?.term) continue
    const key = `${head.term}\u0000${head.reading || ''}`
    let row = byKey.get(key)
    if (!row) {
      row = { term: head.term, reading: head.reading && head.reading !== head.term ? head.reading : '', senses: [], frequency: null, pitch: [], tags: [] }
      byKey.set(key, row)
      out.push(row)
    }
    for (const definition of entry.definitions || []) {
      const glosses = definitionLines(definition.entries)
      if (glosses.length) row.senses.push({ dictionary: String(definition.dictionaryAlias || definition.dictionary || ''), glosses: glosses.slice(0, 12) })
    }
    for (const frequency of entry.frequencies || []) {
      const value = Number(frequency?.frequency)
      if (frequency?.frequencyMode !== 'occurrence-based' && Number.isFinite(value) && value > 0 && (row.frequency === null || value < row.frequency)) row.frequency = value
    }
    for (const group of entry.pronunciations || []) {
      for (const item of group?.pronunciations || []) if (item?.type === 'pitch-accent' && Number.isFinite(Number(item.positions)) && !row.pitch.includes(Number(item.positions))) row.pitch.push(Number(item.positions))
    }
    for (const tag of head.wordClasses || []) if (!row.tags.includes(tag)) row.tags.push(String(tag))
  }
  return out.filter(row => row.senses.length).slice(0, limit)
}

/**
 * Short meanings for the chips: each entry's first real meaning — a form's pointer
 * ("verbal noun of بحر", "plural of Haus") only when there's nothing else.
 */
export function glossChips(entries, max = 4) {
  const clean = gloss => String(gloss || '').replace(/^•\s*/, '').replace(/^\([^)]*\)\s*/, '').split(/[;；]/)[0].trim()
  const meanings = []
  const pointers = []
  for (const entry of entries || []) {
    for (const sense of entry.senses || []) {
      const glosses = (sense.glosses || []).map(clean).filter(gloss => gloss && gloss.length <= 80)
      const meaning = glosses.find(gloss => !formOf(gloss))
      if (meaning) { if (!meanings.includes(meaning)) meanings.push(meaning) } else if (glosses[0] && !pointers.includes(glosses[0])) pointers.push(glosses[0])
    }
  }
  return (meanings.length ? meanings : pointers).slice(0, max)
}

export function createYomitan({ url = YOMITAN_DEFAULT_URL, fetcher = (...args) => fetch(...args) } = {}) {
  async function call(path, body = {}) {
    let response
    try {
      response = await fetcher(`${url.replace(/\/+$/, '')}/${path}`, {
        method: 'POST', credentials: 'omit', cache: 'no-store', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(10_000)
      })
    } catch {
      throw new Error('Yomitan isn’t answering. Turn on “Enable Yomitan API” in Yomitan’s settings (it needs yomitan-api installed).')
    }
    if (!response.ok) throw new Error(`Yomitan answered ${response.status}.`)
    return response.json()
  }
  return {
    url,
    version: () => call('serverVersion'),
    async lookup(term) { return yomitanEntries(await call('termEntries', { term })) },
    /** Yomitan's words in a line (its own parser): [[text…]] segments. */
    async tokenize(text, scanLength = 16) {
      const [result] = await call('tokenize', { text, scanLength })
      return (result?.content || []).map(segment => segment.map(piece => String(piece?.text || '')).join(''))
    }
  }
}

// ---- Wiktionary (English definitions of words in any language) ----------------------------------

const decodeEntities = text => String(text).replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
const htmlText = html => decodeEntities(String(html || '').replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim()

/** Wiktionary's /page/definition answer for one language (its code): entries by part of speech. */
export function wiktionaryEntries(answer, language, term) {
  const code = String(language || '').toLowerCase().split('-')[0]
  const groups = (answer && (answer[code] || (code === 'zh' && (answer.cmn || answer.yue)))) || []
  return groups.map(group => ({
    term,
    reading: '',
    senses: [{
      dictionary: `Wiktionary · ${String(group.partOfSpeech || '').trim()}`.replace(/ · $/, ''),
      glosses: (group.definitions || []).map(definition => htmlText(definition.definition)).filter(Boolean).slice(0, 8)
    }],
    frequency: null,
    pitch: [],
    tags: []
  })).filter(entry => entry.senses[0].glosses.length).slice(0, 6)
}

/** The headword a form's definition points to ("dative singular of Haus" → Haus), or ''. */
export function formOf(gloss) {
  const text = String(gloss || '').replace(/&nbsp;|\u00a0/g, ' ').trim().replace(/\s*\([^)]*\)\s*$/, '')
  const match = /(?:singular|plural|form|participle|tense|case|person|comparative|superlative|spelling|imperative|infinitive|gerund|diminutive|feminine|masculine|neuter|verbal noun|noun|abbreviation|initialism|romanization|transliteration|misspelling)\b[^.;:]*?\bof ([\p{L}\p{M}'’-]+(?: [\p{L}\p{M}'’-]+)?)\s*$/u.exec(text)
  return match ? match[1] : ''
}

export async function wiktionaryLookup(term, language, fetcher = (...args) => fetch(...args), { follow = true } = {}) {
  const word = String(term || '').trim()
  if (!word) return []
  // Arabic: the word, then without its prefixes and suffixes, until one is found.
  const forms = follow ? lookupForms(word, language) : [word]
  if (forms.length > 1) {
    for (const form of forms) {
      const found = await wiktionaryLookup(form, language, fetcher, { follow: false })
      if (found.length) {
        const glosses = found.flatMap(entry => entry.senses[0].glosses)
        const lemma = glosses.length && glosses.every(gloss => formOf(gloss)) ? formOf(glosses[0]) : ''
        const more = lemma && lemma !== form ? await wiktionaryLookup(lemma, language, fetcher, { follow: false }).catch(() => []) : []
        return [...found, ...more].slice(0, 6)
      }
    }
    return []
  }
  // Titles are case-sensitive: as written, then lower case, then capitalized (German nouns).
  // (Arabic titles are written without vowel marks: "verbal noun of بَحَرَ" is at بحر.)
  const bare = String(language || '').split('-')[0] === 'ar' ? word.replace(ARABIC_MARKS, '') : word
  const tries = [...new Set([word, bare, word.toLocaleLowerCase(), word[0].toLocaleUpperCase() + word.slice(1).toLocaleLowerCase()])]
  for (const title of tries) {
    const response = await fetcher(`https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(title.replace(/ /g, '_'))}`, {
      credentials: 'omit', headers: { 'Api-User-Agent': 'KelmaLanguageLearningExtension/2 (https://github.com/jdmc43/kelma-language-learning-extension)' },
      signal: AbortSignal.timeout(10_000)
    }).catch(() => null)
    if (!response) throw new Error('Wiktionary isn’t reachable right now.')
    if (response.status === 404) continue
    if (!response.ok) throw new Error(`Wiktionary answered ${response.status}.`)
    const entries = wiktionaryEntries(await response.json(), language, title)
    if (!entries.length) continue
    // A form only ("dative singular of Haus"): its headword's entries follow.
    const glosses = entries.flatMap(entry => entry.senses[0].glosses)
    const lemma = follow && glosses.length && glosses.every(gloss => formOf(gloss)) ? formOf(glosses[0]) : ''
    if (lemma && lemma.toLocaleLowerCase() !== title.toLocaleLowerCase()) {
      const more = await wiktionaryLookup(lemma, language, fetcher, { follow: false }).catch(() => [])
      return [...entries, ...more].slice(0, 6)
    }
    return entries
  }
  return []
}
