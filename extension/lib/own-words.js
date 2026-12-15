// The learner's words without a Kelma account, worked out here with @kelma/words and the Kelma
// lexicon (the same service the Immersion API runs, so every app shows the same thing):
//   a KelmaSync account on another server: the word tables on that server (/v2/words/*), with
//     the cards of the notes they link to; an older server without them: kept in this browser;
//   KelmaConnect (Kelma Review) or AnkiConnect (Anki): the tables in this browser, the cards
//     read through it (a word field's word links its note);
//   neither: the tables in this browser, the learner's marks alone.
// Phrases (several words) and languages without a net stay on the word list (word-store.js).
import { storeGet, storeSet } from './store.js'
import { wordKey } from './words.js'
import {
  LEXICON_VERSION, createLexicon, createWordTables, createWordsService, emptyWordData, lexiconCode, mergeWordData,
  netUrl, serviceRequest
} from '../vendor/kelma-words/index.js'
import { createWordsClient, STAGE_OF_LEGACY } from '../vendor/kelma-words/client.js'

const NETS_CACHE = 'kelma-lexicon'

/**
 * The lexicon's nets from jsDelivr (CORS open), kept in the browser's cache, so a language's net is
 * downloaded once per version and the words work offline after.
 */
export function browserLexicon({ version = LEXICON_VERSION, fetchImpl = (...args) => fetch(...args), cacheStorage = globalThis.caches } = {}) {
  let cacheOpened = null
  const openCache = () => {
    cacheOpened ||= (async () => {
      if (!cacheStorage) return null
      const cache = await cacheStorage.open(NETS_CACHE)
      // Another version's nets: no longer needed.
      for (const request of await cache.keys()) if (!request.url.includes(`@nets-${version}/`)) await cache.delete(request)
      return cache
    })().catch(() => null)
    return cacheOpened
  }
  return createLexicon({
    version,
    // The panel keeps the nets it used last within ~300 MB (a large net takes 50–150 MB in memory); one let go is
    // read again from the browser's cache.
    budget: 300e6,
    async bytesOf(code) {
      const url = netUrl(code, version)
      const cache = await openCache()
      const hit = await cache?.match(url).catch(() => null)
      if (hit) return new Uint8Array(await hit.arrayBuffer())
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(90_000) })
      if (!response.ok) throw new Error(`The word list for ${code} couldn’t be downloaded (${response.status}).`)
      const bytes = new Uint8Array(await response.arrayBuffer())
      await cache?.put(url, new Response(bytes, { headers: { 'content-type': 'application/gzip' } })).catch(() => {})
      return bytes
    }
  })
}

let shared = null
/** One lexicon for the panel (its nets stay loaded across accounts and decks). */
export const sharedLexicon = () => (shared ||= browserLexicon())

/** A UUID from what an operation is (running a migration again sends the same ids: nothing twice). */
export async function operationId(...parts) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts.join('\u0000')))
  const hex = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${'89ab'[parseInt(hex[16], 16) % 4]}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/**
 * KelmaSync's word tables (GET /v2/words/data, then its changes; POST /v2/words/ops) for a
 * KelmaSync account: the server keeps them, the extension works the states out.
 */
export function syncWordSource({ server, token, fetchImpl = (...args) => fetch(...args), freshMs = 1500, now = () => Date.now() }) {
  const cache = new Map()
  async function call(path, { method = 'GET', body = null } = {}) {
    const response = await fetchImpl(`${server}${path}`, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
      headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : null
    })
    const payload = await response.json().catch(() => null)
    if (!response.ok) {
      const error = new Error(payload?.message || payload?.error || `KelmaSync answered ${response.status}`)
      error.status = response.status
      throw error
    }
    return payload
  }
  const changes = (code, since) => call(`/v2/words/data/changes?language=${encodeURIComponent(code)}&since=${encodeURIComponent(since)}`)
  return {
    kind: 'sync',
    /** Whether the server keeps word tables (an older KelmaSync doesn't). */
    async available() {
      try {
        await call('/v2/words/languages')
        return true
      } catch (err) {
        if (err.status === 404 || err.status === 405) return false
        throw err
      }
    },
    async data(code) {
      const had = cache.get(code)
      if (had && !had.stale && now() - had.at < freshMs) return { ...had.data, cursor: had.cursor }
      let entry
      if (!had) {
        const snapshot = await call(`/v2/words/data?language=${encodeURIComponent(code)}`)
        entry = { data: mergeWordData(emptyWordData(), snapshot), cursor: snapshot.serverTime }
      } else {
        const changed = await changes(code, had.cursor)
        entry = { data: mergeWordData(had.data, changed), cursor: changed.serverTime }
      }
      cache.set(code, { ...entry, at: now() })
      return { ...entry.data, cursor: entry.cursor }
    },
    touch(code) {
      const had = cache.get(code)
      if (had) had.stale = true
    },
    changesSince: changes,
    sendOps: operations => call('/v2/words/ops', { method: 'POST', body: { operations } })
  }
}

/**
 * The word tables in this browser (one learner), with the cards from KelmaConnect or AnkiConnect
 * when it is on: connect.modelCards({ notes }) → { cards, fieldWords: [{ word, note }] }.
 */
export function localWordSource({ owner, lexicon, connect = null, storage = { get: storeGet, set: storeSet } }) {
  const storageKey = code => `lle.wordTables:${owner}:${code}`
  let lastCards = { cards: [], fieldWords: [] }
  const tables = createWordTables({
    load: async code => (await storage.get(storageKey(code)))[storageKey(code)] || null,
    save: (code, stored) => storage.set({ [storageKey(code)]: stored }),
    cards: async (code, notes) => {
      if (!connect) return []
      lastCards = await connect.modelCards({ notes }).catch(() => lastCards)
      return lastCards.cards
    },
    // A word field's word: its lemma (the lexicon's, else its own) teaches that note.
    links: async code => {
      if (!connect || !lastCards.fieldWords.length) return []
      const net = await lexicon.forCode(code)
      return lastCards.fieldWords.map(({ word, note }) => {
        const hits = net.lookup(word)
        const pick = hits.find(hit => hit.self) || hits[0]
        return pick ? { lemma: pick.id, note, how: 'auto' } : { lemma: `user:${code}:${wordKey(word)}`, note, headword: word, how: 'auto' }
      })
    }
  })
  return {
    kind: 'local',
    available: async () => true,
    data: code => tables.data(code),
    touch: () => {},
    changesSince: (code, since) => tables.changesSince(code, since),
    sendOps: operations => tables.sendOps(operations),
    storageKey
  }
}

// A table's rows by what identifies them (as KelmaSync's changes do).
const ROW_KEYS = {
  marks: row => row.lemma,
  links: row => `${row.lemma}\u0000${row.note}`,
  forms: row => `${row.form}\u0000${row.lemma}`,
  userLemmas: row => row.lemma,
  meanings: row => row.lemma,
  cards: row => String(row.card)
}

/**
 * Kelma Review's own words through KelmaConnect (its Words view's, synced with KelmaSync): read and changed there,
 * worked out here. KelmaConnect has no cursor: what changed since is the difference from the last read. A word
 * field's words still link their notes here (cards Kelma Review hasn't linked to a word yet).
 */
export function kelmaReviewWordSource({ words, lexicon, connect }) {
  const last = new Map() // code → { data, clock }
  let clock = 0
  let fieldWords = []
  async function read(code) {
    const [own, cards] = await Promise.all([words.data(code), connect.modelCards({ notes: [] }).catch(() => ({ cards: [], fieldWords: [] }))])
    fieldWords = cards.fieldWords || []
    const net = fieldWords.length ? await lexicon.forCode(code) : null
    const linked = new Set((own.links || []).map(link => `${link.lemma}\u0000${link.note}`))
    const derived = fieldWords.map(({ word, note }) => {
      const hits = net.lookup(word)
      const pick = hits.find(hit => hit.self) || hits[0]
      return pick ? { lemma: pick.id, note, how: 'auto', at: 0 } : null
    }).filter(link => link && !linked.has(`${link.lemma}\u0000${link.note}`))
    const fieldCards = (cards.cards || []).filter(card => !(own.cards || []).some(row => String(row.card) === String(card.card)))
    return { ...emptyWordData(), ...own, links: [...(own.links || []), ...derived], cards: [...(own.cards || []), ...fieldCards] }
  }
  async function snapshot(code) {
    const data = await read(code)
    const had = last.get(code)
    const changed = {}
    for (const [table, key] of Object.entries(ROW_KEYS)) {
      const before = new Map((had?.data?.[table] || []).map(row => [key(row), JSON.stringify(row)]))
      const now = new Map((data[table] || []).map(row => [key(row), row]))
      changed[table] = [...now].filter(([id, row]) => before.get(id) !== JSON.stringify(row)).map(([, row]) => row)
      for (const [id] of before) if (!now.has(id)) changed[table].push({ ...JSON.parse(before.get(id)), deleted: true })
    }
    if (!had || Object.values(changed).some(rows => rows.length)) clock++
    last.set(code, { data, clock, changed })
    return { data, changed }
  }
  return {
    kind: 'kelma-review',
    available: async () => true,
    async data(code) {
      const { data } = await snapshot(code)
      return { ...data, cursor: String(clock) }
    },
    touch: () => {},
    async changesSince(code, since) {
      const { changed } = await snapshot(code)
      void since
      return { ...changed, serverTime: String(clock) }
    },
    async sendOps(operations) {
      const results = await words.operations(operations)
      return { serverTime: String(clock), results }
    }
  }
}

/**
 * The word list's single words (the learner's marks and meanings from before) as operations on the
 * tables: each word by its lemma (the lexicon's, else their own), its status as a mark, its
 * meaning, and a form the lexicon gives another lemma as their correction. Phrases stay on the list.
 */
export async function legacyOperations({ owner, code, net, entries, now = Date.now() }) {
  const operations = []
  const moved = []
  const seen = new Set()
  const push = async (op, ...identity) => {
    const id = await operationId(owner, 'list', code, op.op, ...identity)
    if (seen.has(id)) return
    seen.add(id)
    operations.push({ id, ...op })
  }
  const ownLemmas = new Map()
  const lemmaOf = head => {
    const hits = net.lookup(head)
    const pick = hits.find(hit => hit.self) || hits[0]
    if (pick) return pick.id
    const id = `user:${code}:${wordKey(head)}`
    ownLemmas.set(id, head)
    return id
  }
  for (const [key, entry] of Object.entries(entries || {})) {
    if (!key || key.includes(' ')) continue
    const head = wordKey(entry?.formOf) || key
    const lemma = lemmaOf(head)
    const at = Date.parse(entry?.lastUpdated || '') || now
    const stage = STAGE_OF_LEGACY[String(entry?.learnStatus || '').toLowerCase()]
    if (stage) await push({ op: 'mark', lemma, state: stage, at }, lemma)
    const meaning = String(entry?.meaning || '').trim()
    if (meaning && key === head) await push({ op: 'setMeaning', lemma, meaning: meaning.slice(0, 2000), source: 'you' }, lemma)
    if (key !== head && !net.lookup(key).some(hit => hit.id === lemma)) await push({ op: 'addForm', lemma, form: key }, lemma, key)
    moved.push(key)
  }
  const own = []
  for (const [lemma, headword] of ownLemmas) own.push({ id: await operationId(owner, 'list', code, 'addLemma', lemma), op: 'addLemma', lemma, headword })
  return { operations: [...own, ...operations], moved }
}

const OPS_PER_REQUEST = 500

/**
 * The words for the panel without a Kelma account: the same shape as word-store.js's (list,
 * model, load, resolve, refresh, setState, setMeaning, applyAdded, suggestions).
 * @param {object} input
 * @param {object} input.legacy the word list (localWords or connectWords): phrases, and languages without a net
 * @param {() => Promise<object>} input.source the tables' source (syncWordSource, localWordSource), picked once
 */
export function ownModelWords({ owner, from, dialect = '', legacy, source, lexicon = sharedLexicon(), storage = { get: storeGet, set: storeSet }, now = () => Date.now() }) {
  const code = lexiconCode(from, dialect)
  let parts = null
  let client = null
  let enabled = false
  let meanings = new Map()

  async function setUp() {
    parts = await source()
    const service = createWordsService({
      forLanguage: (language, variety) => lexicon.forLanguage(language, variety),
      data: (who, language) => parts.data(language),
      touch: (who, language) => parts.touch(language),
      changesSince: (who, language, since) => parts.changesSince(language, since),
      sendOps: (who, operations) => parts.sendOps(operations),
      version: lexicon.version
    })
    client = createWordsClient({ request: serviceRequest(service, owner), language: from, dialect })
  }

  // Once per learner and language: the word list's single words moved into the tables (kept as a
  // copy), then left on the list no more.
  async function migrate() {
    const doneKey = `lle.wordsMoved:${owner}:${code}`
    if ((await storage.get(doneKey))[doneKey]) return
    const entries = legacy.ownEntries ? legacy.ownEntries() : legacy.list.toJSON()
    const { net } = await lexicon.forLanguage(from, dialect)
    const { operations, moved } = await legacyOperations({ owner, code, net, entries, now: now() })
    for (let start = 0; start < operations.length; start += OPS_PER_REQUEST) {
      await parts.sendOps(operations.slice(start, start + OPS_PER_REQUEST).map(op => ({ ...op, language: code })))
    }
    if (moved.length) {
      await storage.set({ [`lle.wordsBackup:${owner}:${code}`]: { at: new Date(now()).toISOString(), entries } })
      await legacy.forget?.(moved)
    }
    await storage.set({ [doneKey]: { at: new Date(now()).toISOString(), moved: moved.length } })
  }

  async function readMeanings() {
    const data = await parts.data(code)
    meanings = new Map((data.meanings || []).map(row => [row.lemma, row.meaning]))
  }

  const isPhrase = text => /\s/.test(String(text || '').trim())

  // A word's lemma: the one it shows (resolved here if needed), else the learner's own.
  async function lemmaFor(text) {
    await client.ensure([text])
    const lemma = client.info(text)?.lemma
    if (lemma) return { id: lemma }
    return { id: `user:${code}:${wordKey(text)}`, own: true, headword: String(text).trim() }
  }

  async function send(operations) {
    const answer = await client.ops(operations.map(op => ({ id: crypto.randomUUID(), ...op })))
    const failed = (answer?.results || []).find(result => result.error)
    if (failed) throw new Error(failed.error)
    // An own lemma or a correction: the words may resolve to it now.
    if (operations.some(op => ['addLemma', 'addForm', 'removeForm'].includes(op.op))) await client.refresh()
    if (operations.some(op => op.op === 'setMeaning' || op.op === 'clearMeaning')) await readMeanings()
    return answer
  }

  const view = list => ({
    ...list,
    stateOf: word => (client.has(word) ? client.legacyStateOf(word) : list.stateOf(word)),
    // A word's meaning: its lemma's (the list keeps phrases').
    entry: word => {
      if (isPhrase(word) || !client.has(word)) return list.entry(word)
      const meaning = meanings.get(client.info(word)?.lemma)
      return meaning ? { ...list.entry(word), meaning } : list.entry(word)
    },
    headOf: word => (isPhrase(word) || !client.has(word) ? list.headOf(word) : word)
  })

  return {
    get list() { return enabled ? view(legacy.list) : legacy.list },
    /** The words worked out here (null for a language without a net, or before load). */
    get model() { return enabled ? client : null },
    get source() { return parts?.kind || null },
    async load(options) {
      await legacy.load(options)
      if (!code) return legacy.list
      if (!client) await setUp()
      if (!enabled) {
        await migrate()
        enabled = await client.start()
      } else await client.refresh()
      if (enabled) await readMeanings()
      return this.list
    },
    async resolve(lines) {
      if (enabled) await client.resolve(lines)
    },
    async refresh() {
      if (!enabled) return
      await client.refresh()
      await readMeanings()
    },
    async setState(text, state) {
      if (!enabled || isPhrase(text)) return legacy.setState(text, state)
      const lemma = await lemmaFor(text)
      const stage = state ? STAGE_OF_LEGACY[state] || 'unreviewed' : null
      if (stage) client.set(lemma.id, stage)
      await send([
        ...(lemma.own ? [{ op: 'addLemma', lemma: lemma.id, headword: lemma.headword }] : []),
        stage ? { op: 'mark', lemma: lemma.id, state: stage, at: now() } : { op: 'unmark', lemma: lemma.id, at: now() }
      ])
    },
    async setMeaning(text, meaning) {
      if (!enabled || isPhrase(text)) return legacy.setMeaning(text, meaning)
      const lemma = await lemmaFor(text)
      const clean = String(meaning || '').trim()
      await send([
        ...(lemma.own ? [{ op: 'addLemma', lemma: lemma.id, headword: lemma.headword }] : []),
        clean ? { op: 'setMeaning', lemma: lemma.id, meaning: clean.slice(0, 2000), source: 'you' } : { op: 'clearMeaning', lemma: lemma.id }
      ])
    },
    /**
     * A card was added: its word's lemma is linked to the card's note (its cards give the state);
     * without a note (nowhere to read cards from), marked with the card's status. A form tapped on
     * the video that the lexicon gives another lemma becomes the learner's correction.
     */
    async applyAdded(words, { status = 'new', rootText = '', noteId = '' } = {}) {
      const root = String(rootText || words?.[0]?.form || '').trim()
      if (!enabled || !root || isPhrase(root)) return legacy.applyAdded(words, { status, rootText })
      const lemma = await lemmaFor(root)
      client.set(lemma.id, STAGE_OF_LEGACY[status] || 'unreviewed')
      const forms = []
      for (const word of words || []) {
        const form = String(word?.form || '').trim()
        if (!form || isPhrase(form) || wordKey(form) === wordKey(root)) continue
        await client.ensure([form])
        if (!client.info(form)?.candidates?.some(candidate => candidate.id === lemma.id)) forms.push({ op: 'addForm', lemma: lemma.id, form })
      }
      const note = String(noteId || '').trim()
      await send([
        ...(lemma.own ? [{ op: 'addLemma', lemma: lemma.id, headword: lemma.headword }] : []),
        note ? { op: 'link', lemma: lemma.id, note, how: 'card-maker', at: now() } : { op: 'mark', lemma: lemma.id, state: STAGE_OF_LEGACY[status] || 'unreviewed', at: now() },
        ...forms
      ])
      return [wordKey(root)]
    },
    suggestions: (text, context) => legacy.suggestions(text, context)
  }
}

/**
 * The source for a session: with KelmaConnect on, Kelma Review's own words (1.1 and later); with an
 * older KelmaConnect or AnkiConnect, this browser's tables and its cards; else a KelmaSync server's
 * tables when it keeps them; else this browser's.
 */
export function pickWordSource({ session, owner, lexicon = sharedLexicon(), connect = null }) {
  return async () => {
    if (connect?.active?.()) {
      // Kelma Review (KelmaConnect 1.1): its own words, the same as its Words view and KelmaSync.
      const words = await connect.kelmaWords?.().catch(() => null)
      if (words) return kelmaReviewWordSource({ words, lexicon, connect })
      return localWordSource({ owner, lexicon, connect })
    }
    if (session?.server && session?.token) {
      const remote = syncWordSource({ server: session.server, token: session.token })
      if (await remote.available().catch(() => false)) return remote
    }
    return localWordSource({ owner, lexicon })
  }
}
