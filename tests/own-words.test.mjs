// Words without a Kelma account, worked out in the extension with the lexicon (own-words.js).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

// chrome.storage.local before the extension's modules load (store.js reads it then); each test
// gives it its own memory.
let backing = null
globalThis.chrome = { storage: { local: { get: keys => backing.get(keys), set: entries => backing.set(entries) } } }
const { browserLexicon, legacyOperations, localWordSource, ownModelWords, pickWordSource, syncWordSource, operationId } = await import('../extension/lib/own-words.js')
const { localWords, connectWords } = await import('../extension/lib/word-store.js')
const { loadNet } = await import('../extension/vendor/kelma-words/index.js')

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.resolve('@kelma/words'))), '..', 'tests', 'fixtures')
const nets = JSON.parse(readFileSync(path.join(fixtures, 'nets.json'), 'utf8'))

// The CDN (jsDelivr) and the browser's cache, in memory.
function fakeCdn() {
  const downloads = []
  const fetchImpl = async url => {
    downloads.push(url)
    const code = /\/([a-z]+)\.json\.gz$/.exec(url)?.[1]
    if (!nets[code] || code === 'about') return new Response('missing', { status: 404 })
    return new Response(gzipSync(JSON.stringify(nets[code])))
  }
  const stores = new Map()
  const cacheStorage = {
    open: async name => {
      if (!stores.has(name)) stores.set(name, new Map())
      const store = stores.get(name)
      return {
        keys: async () => [...store.keys()].map(url => ({ url })),
        delete: async request => store.delete(request.url),
        match: async url => (store.has(url) ? new Response(store.get(url)) : undefined),
        put: async (url, response) => { store.set(url, new Uint8Array(await response.arrayBuffer())) }
      }
    }
  }
  return { downloads, fetchImpl, cacheStorage, stores }
}

// chrome.storage.local, in memory.
function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial))
  return {
    data,
    get: async keys => Object.fromEntries([keys].flat().filter(key => data.has(key)).map(key => [key, structuredClone(data.get(key))])),
    set: async entries => { for (const [key, value] of Object.entries(entries)) data.set(key, structuredClone(value)) }
  }
}

test('the lexicon: downloaded from the CDN once, then from the browser\'s cache (another version\'s let go)', async () => {
  const cdn = fakeCdn()
  const first = browserLexicon({ version: 'v1', fetchImpl: cdn.fetchImpl, cacheStorage: cdn.cacheStorage })
  assert.equal((await first.forLanguage('German')).code, 'de')
  assert.deepEqual(cdn.downloads, ['https://cdn.jsdelivr.net/gh/jdmc43/kelma-lexicon@nets-v1/de.json.gz'])
  const again = browserLexicon({ version: 'v1', fetchImpl: cdn.fetchImpl, cacheStorage: cdn.cacheStorage })
  await again.forLanguage('German')
  assert.equal(cdn.downloads.length, 1, 'the panel opened again: from the cache, offline')
  const next = browserLexicon({ version: 'v2', fetchImpl: cdn.fetchImpl, cacheStorage: cdn.cacheStorage })
  await next.forLanguage('German')
  assert.deepEqual([...cdn.stores.get('kelma-lexicon').keys()], ['https://cdn.jsdelivr.net/gh/jdmc43/kelma-lexicon@nets-v2/de.json.gz'])
  await assert.rejects(next.forLanguage('French'), /couldn’t be downloaded \(404\)/)
})

test('operation ids: the same for the same operation (a migration run again sends nothing new), UUID-shaped', async () => {
  const a = await operationId('me', 'list', 'de', 'mark', 'de:Haus')
  assert.equal(a, await operationId('me', 'list', 'de', 'mark', 'de:Haus'))
  assert.notEqual(a, await operationId('me', 'list', 'de', 'mark', 'de:gehen'))
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})

test('the word list\'s words as operations: lemma marks, meanings, own words, corrections; phrases stay', async () => {
  const net = loadNet(nets.de)
  const { operations, moved } = await legacyOperations({
    owner: 'me', code: 'de', net, now: 5,
    entries: {
      haus: { formOf: 'haus', learnStatus: 'young', meaning: 'house', lastUpdated: '2026-01-01T00:00:00Z' },
      'häusern': { formOf: 'haus', learnStatus: 'young' },
      moin: { formOf: 'moin', learnStatus: 'learning' },
      ging: { formOf: 'blicken', learnStatus: 'ignore' },
      'der hund': { formOf: 'der hund', learnStatus: 'learning' }
    }
  })
  const plain = operations.map(({ id, ...op }) => op)
  assert.deepEqual(plain, [
    { op: 'addLemma', lemma: 'user:de:moin', headword: 'moin' },
    { op: 'mark', lemma: 'de:Haus', state: 'memorizing', at: Date.parse('2026-01-01T00:00:00Z') },
    { op: 'setMeaning', lemma: 'de:Haus', meaning: 'house', source: 'you' },
    { op: 'mark', lemma: 'user:de:moin', state: 'inreview', at: 5 },
    { op: 'mark', lemma: 'de:blicken', state: 'ignored', at: 5 },
    { op: 'addForm', lemma: 'de:blicken', form: 'ging' }
  ])
  assert.deepEqual(moved.sort(), ['ging', 'haus', 'häusern', 'moin'])
})

function localSetup({ entries = {}, connect = null } = {}) {
  const cdn = fakeCdn()
  const lexicon = browserLexicon({ version: 'v1', fetchImpl: cdn.fetchImpl, cacheStorage: cdn.cacheStorage })
  const storage = memoryStorage({ 'lle.words:me:German': entries })
  backing = storage
  const make = () => ownModelWords({
    owner: 'me', from: 'German', storage, lexicon,
    legacy: connect ? connectWords('me', { from: 'German', cardStates: async () => ({}) }) : localWords('me', { from: 'German' }),
    source: async () => localWordSource({ owner: 'me', lexicon, connect, storage })
  })
  return { storage, lexicon, make, cdn }
}

test('no account: the learner\'s words moved into the tables once; the states worked out here', async () => {
  const setup = localSetup({ entries: {
    haus: { formOf: 'haus', learnStatus: 'young', meaning: 'house' },
    'der hund': { formOf: 'der hund', learnStatus: 'learning' }
  } })
  const words = setup.make()
  await words.load()
  assert.ok(words.model, 'German has a net: worked out here')
  await words.resolve(['Die Häusern ging', 'der Hund'])
  assert.equal(words.list.stateOf('Häusern'), 'young', 'a form of the learner\'s Haus')
  assert.equal(words.list.entry('Häusern').meaning, 'house', 'its lemma\'s meaning')
  assert.equal(words.model.dotOf('ging'), true)
  assert.equal(words.list.phrases().states.get('der hund'), 'learning', 'phrases stay on the list')
  assert.deepEqual(Object.keys(setup.storage.data.get('lle.words:me:German')), ['der hund'], 'single words off the list')
  assert.ok(setup.storage.data.get('lle.wordsBackup:me:de').entries.haus, 'a copy kept')
  assert.equal(setup.storage.data.get('lle.wordTables:me:de').tables.marks['de:Haus'].state, 'memorizing')

  // The panel opened again: nothing moved twice; the tables read back.
  const again = setup.make()
  await again.load()
  await again.resolve(['Haus'])
  assert.equal(again.list.stateOf('Haus'), 'young')
  assert.equal(Object.keys(setup.storage.data.get('lle.wordTables:me:de').tables.marks).length, 1)
})

test('no account: pressing a state, a word the lexicon lacks, a meaning, a phrase', async () => {
  const setup = localSetup()
  const words = setup.make()
  await words.load()
  await words.resolve(['Ich ging nach Häusern moin'])
  await words.setState('ging', 'mature')
  assert.equal(words.list.stateOf('ging'), 'mature')
  assert.equal(setup.storage.data.get('lle.wordTables:me:de').tables.marks['de:gehen'].state, 'stable')

  await words.setState('moin', 'learning')
  assert.equal(words.list.stateOf('moin'), 'learning', 'its own lemma')
  assert.equal(words.model.info('moin').lemma, 'user:de:moin')

  await words.setMeaning('Häusern', 'houses')
  await words.resolve(['Haus'])
  assert.equal(words.list.entry('Haus').meaning, 'houses', 'on the lemma: every form shows it')

  await words.setState('ging', null)
  assert.equal(words.list.stateOf('ging'), null, 'unmarked')

  await words.setState('nach Hause', 'young')
  assert.equal(words.list.phrases().states.get('nach hause'), 'young')
})

test('KelmaConnect: a word field\'s word and a card added from here, by their cards', async () => {
  let state = { cards: [{ note: '11', card: 1, phase: 'review', scheduledDays: 30, suspended: false, lastReview: 1 }], fieldWords: [{ word: 'Blick', note: '11' }] }
  const asked = []
  const connect = { active: () => true, modelCards: async ({ notes }) => { asked.push(notes); return state } }
  const setup = localSetup({ connect })
  const words = setup.make()
  await words.load()
  await words.resolve(['Blicke gehen Häusern'])
  assert.equal(words.list.stateOf('Blicke'), 'mature', 'the field\'s word, by its card')

  // A card added through KelmaConnect for "Haus" (its note 12, outside the word field's cards):
  // linked to its note, and new by its card at once; reviewed in Kelma Review, learning.
  const fresh = { note: '12', card: 2, phase: 'new', scheduledDays: 0, suspended: false, lastReview: 0 }
  state = { ...state, cards: [...state.cards, fresh] }
  await words.applyAdded([{ form: 'Haus' }, { form: 'Häusern' }], { status: 'new', rootText: 'Haus', noteId: '12' })
  assert.deepEqual(asked.at(-1), ['12'], 'its note\'s cards asked for')
  assert.equal(words.list.stateOf('Häusern'), 'new')
  assert.equal(setup.storage.data.get('lle.wordTables:me:de').tables.links['de:Haus\u000012'].how, 'card-maker')
  state = { ...state, cards: [state.cards[0], { ...fresh, phase: 'learning', lastReview: 9e12 }] }
  await words.refresh()
  assert.equal(words.list.stateOf('Häusern'), 'learning')
})

test('the source: KelmaConnect on → this browser; a KelmaSync server with word tables → there; an older one → this browser', async () => {
  const connect = { active: () => true }
  assert.equal((await pickWordSource({ session: { server: 'https://sync.example', token: 't' }, owner: 'me', connect })()).kind, 'local')
  const realFetch = globalThis.fetch
  try {
    globalThis.fetch = async () => new Response('{"languages":[]}', { status: 200 })
    assert.equal((await pickWordSource({ session: { server: 'https://sync.example', token: 't' }, owner: 'me', connect: { active: () => false } })()).kind, 'sync')
    globalThis.fetch = async () => new Response('{"error":"not_found"}', { status: 404 })
    assert.equal((await pickWordSource({ session: { server: 'https://old.example', token: 't' }, owner: 'me' })()).kind, 'local')
  } finally {
    globalThis.fetch = realFetch
  }
})

test('a language without a net (Turkish): the word list, as before', async () => {
  const setup = localSetup()
  const words = ownModelWords({ owner: 'me', from: 'Turkish', storage: setup.storage, lexicon: setup.lexicon, legacy: localWords('me', { from: 'Turkish' }), source: async () => { throw new Error('not asked') } })
  await words.load()
  assert.equal(words.model, null)
  await words.setState('kedi', 'learning')
  assert.equal(words.list.stateOf('kedi'), 'learning')
})

// Against a real KelmaSync (its word tables): KELMA_WORDS_SYNC_URL=http://localhost:8099 KELMA_WORDS_SYNC_SECRET=… npm test
const SYNC = process.env.KELMA_WORDS_SYNC_URL
const SECRET = process.env.KELMA_WORDS_SYNC_SECRET
test('a KelmaSync account (not Kelma): the tables on the server, the states worked out here', { skip: !SYNC || !SECRET ? 'set KELMA_WORDS_SYNC_URL and KELMA_WORDS_SYNC_SECRET' : false }, async () => {
  const email = `ext-own-${Date.now()}@kelma.test`
  const minted = await (await fetch(`${SYNC}/v2/internal/token`, { method: 'POST', headers: { 'x-internal-secret': SECRET, 'content-type': 'application/json' }, body: JSON.stringify({ email }) })).json()
  const token = minted.hkey || minted.token
  const cdn = fakeCdn()
  const lexicon = browserLexicon({ version: 'v1', fetchImpl: cdn.fetchImpl, cacheStorage: cdn.cacheStorage })
  const storage = memoryStorage({ 'lle.words:sync:German': { haus: { formOf: 'haus', learnStatus: 'young' } } })
  backing = storage
  const make = () => ownModelWords({ owner: 'sync', from: 'German', storage, lexicon, legacy: localWords('sync', { from: 'German' }), source: pickWordSource({ session: { server: SYNC, token }, owner: 'sync', lexicon }) })
  const words = make()
  await words.load()
  assert.equal(words.source, 'sync')
  await words.resolve(['Häusern ging'])
  assert.equal(words.list.stateOf('Häusern'), 'young', 'moved to the server')
  await words.setState('ging', 'mature')
  const data = await (await fetch(`${SYNC}/v2/words/data?language=de`, { headers: { authorization: `Bearer ${token}` } })).json()
  assert.deepEqual(data.marks.map(mark => [mark.lemma, mark.state]).sort(), [['de:Haus', 'memorizing'], ['de:gehen', 'stable']])
  // Another device (Kelma Review) marks; this panel sees it after a refresh.
  await fetch(`${SYNC}/v2/words/ops`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ operations: [{ id: crypto.randomUUID(), op: 'mark', language: 'de', lemma: 'de:gehen', state: 'ignored', at: Date.now() + 1000 }] }) })
  await words.refresh()
  assert.equal(words.list.stateOf('ging'), 'ignore')
  // A second panel: nothing moved twice (the same operation ids).
  storage.data.delete('lle.wordsMoved:sync:de')
  storage.data.set('lle.words:sync:German', { haus: { formOf: 'haus', learnStatus: 'young' } })
  await make().load()
  const after = await (await fetch(`${SYNC}/v2/words/data?language=de`, { headers: { authorization: `Bearer ${token}` } })).json()
  assert.equal(after.marks.length, 2)
  void syncWordSource
})

test('Kelma Review through KelmaConnect 1.1: its own words, changed there; a word field\'s words still link', async () => {
  // Kelma Review's word tables, as kelmaWords answers them (notes numbered as KelmaConnect numbers them).
  const review = { marks: [{ lemma: 'de:gehen', state: 'stable', at: 1 }], links: [], forms: [], userLemmas: [], meanings: [], cards: [] }
  const sent = []
  const words = {
    data: async () => structuredClone(review),
    operations: async operations => {
      sent.push(...operations)
      for (const op of operations) if (op.op === 'mark') review.marks.push({ lemma: op.lemma, state: op.state, at: op.at })
      return operations.map(op => ({ id: op.id, applied: true }))
    }
  }
  const connect = { active: () => true, kelmaWords: async () => words, modelCards: async () => ({ cards: [{ note: '11', card: 1, phase: 'review', scheduledDays: 30, suspended: false, lastReview: 1 }], fieldWords: [{ word: 'Blick', note: '11' }] }) }
  const cdn = fakeCdn()
  const lexicon = browserLexicon({ version: 'v1', fetchImpl: cdn.fetchImpl, cacheStorage: cdn.cacheStorage })
  const storage = memoryStorage()
  backing = storage
  const source = pickWordSource({ session: null, owner: 'kr', lexicon, connect })
  const store = ownModelWords({ owner: 'kr', from: 'German', storage, lexicon, legacy: connectWords('kr', { from: 'German', cardStates: async () => ({}) }), source })
  await store.load()
  assert.equal(store.source, 'kelma-review')
  await store.resolve(['ging Blicke Häuser'])
  assert.equal(store.list.stateOf('ging'), 'mature', 'Kelma Review\'s mark')
  assert.equal(store.list.stateOf('Blicke'), 'mature', 'a word field\'s word, by its card')
  await store.setState('Häuser', 'learning')
  assert.deepEqual(sent.map(op => [op.op, op.lemma, op.state]), [['mark', 'de:Haus', 'inreview']], 'sent to Kelma Review (by its lemma), not kept here')
  assert.equal(store.list.stateOf('Häuser'), 'learning')
  assert.equal([...storage.data.keys()].some(key => key.startsWith('lle.wordTables:')), false, 'no tables in this browser')
  // Kelma Review's Words view (or a sync) changes a word: the next refresh shows it.
  review.marks.push({ lemma: 'de:gehen', state: 'ignored', at: 9 })
  await store.refresh()
  assert.equal(store.list.stateOf('ging'), 'ignore')
})
