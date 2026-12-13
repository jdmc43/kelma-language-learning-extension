import { test } from 'node:test'
import assert from 'node:assert/strict'
import { kelmaWords } from '../extension/lib/word-store.js'
import { createWordList } from '../extension/lib/words.js'
import { createKelmaApi } from '../extension/lib/kelma-api.js'

// Kelma's server, as far as words go: what it has, and what it answers.
function server(initial = {}) {
  const known = structuredClone(initial)
  const calls = []
  let gate = null
  return {
    known, calls,
    hold() { let open; gate = new Promise(resolve => { open = resolve }); return () => { gate = null; open() } },
    api: {
      knownWords: async () => { const snapshot = structuredClone(known); if (gate) await gate; return snapshot },
      setWordState: async (word, status, options) => { calls.push({ word, status, autoForm: options.videoSettings?.autoForm }); known[word] = { learnStatus: status, formOf: word, cardId: 'manual' }; return { addedWords: [{ form: word }], formsPending: options.videoSettings?.autoForm === true, meaningPending: false } },
      saveMeaning: async (word, meaning) => { known[word] = { ...known[word], meaning } },
      translations: async () => []
    }
  }
}

test('Kelma words: Auto Forms is read when a word is saved, and the forms Kelma writes after are reported', async () => {
  const kelma = server()
  let settings = { autoForm: true }
  let pending = 0
  const words = kelmaWords(kelma.api, { from: 'German', to: 'English', videoSettings: () => settings, onPending: () => pending++ })
  await words.load()
  await words.setState('Haus', 'learning')
  settings = { autoForm: false }
  await words.setState('Hund', 'new')
  assert.deepEqual(kelma.calls.map(call => call.autoForm), [true, false])
  assert.equal(pending, 1)
})

test('Kelma words: a reload begun before Kelma saved a change keeps it; Kelma\'s own additions are kept too', async () => {
  const kelma = server({ ist: { learnStatus: 'mature' } })
  const words = kelmaWords(kelma.api, { from: 'German', to: 'English', videoSettings: {} })
  await words.load()
  // A reload that read the words before the change reached Kelma.
  const open = kelma.hold()
  const stale = words.load()
  await words.setState('Haus', 'learning')
  open()
  await stale
  assert.equal(words.list.stateOf('Haus'), 'learning')
  // Kelma then wrote the word's meaning and a form (Auto Meaning, Auto Forms): a later reload has them.
  kelma.known.haus = { ...kelma.known.haus, meaning: 'house' }
  kelma.known.hause = { learnStatus: 'learning', formOf: 'haus', description: 'dative singular' }
  await words.load()
  assert.equal(words.list.entry('haus').meaning, 'house')
  assert.equal(words.list.stateOf('Hause'), 'learning')
  assert.equal(words.list.entry('hause').formOf, 'haus')
})

test('Kelma words: a card\'s word added here stays coloured through a reload before Kelma linked it, then Kelma\'s wins', async () => {
  const kelma = server()
  const words = kelmaWords(kelma.api, { from: 'German', to: 'English', videoSettings: {} })
  await words.load()
  words.applyAdded([{ form: 'Häuser' }], { status: 'new', rootText: 'Haus', cardId: '42' })
  await words.load()
  assert.equal(words.list.stateOf('Häuser'), 'new')
  assert.equal(words.list.entry('häuser').formOf, 'haus')
  // Kelma linked it, with what it adds: kept on top of it.
  kelma.known.haus = { learnStatus: 'new', cardId: '42', formOf: 'haus', meaning: 'house', linkedManually: false }
  await words.load()
  assert.equal(words.list.entry('haus').meaning, 'house')
})

test('Kelma words: a change Kelma refused is not kept by the next reload', async () => {
  const kelma = server()
  kelma.api.setWordState = async () => { throw new Error('offline') }
  const words = kelmaWords(kelma.api, { from: 'German', to: 'English', videoSettings: {} })
  await words.load()
  await assert.rejects(words.setState('Haus', 'young'))
  await words.load()
  assert.equal(words.list.stateOf('Haus'), null)
})

test('two spellings of one key: the one linked to a card wins (kelma.tech\'s mergeKnownWordEntry)', () => {
  const linkedFirst = createWordList({ Haus: { learnStatus: 'young', cardId: '1700000000001', ankiState: 'young' }, haus: { learnStatus: 'new', cardId: 'manual' } })
  assert.equal(linkedFirst.entry('haus').cardId, '1700000000001')
  assert.equal(linkedFirst.stateOf('haus'), 'young')
  const linkedLast = createWordList({ haus: { learnStatus: 'new', cardId: 'manual' }, Haus: { learnStatus: 'young', cardId: '1700000000001', ankiState: 'young' } })
  assert.equal(linkedLast.entry('haus').cardId, '1700000000001')
})

test('Kelma\'s API says when a request saved the learner\'s words (Kelma\'s pages load them again)', async () => {
  let told = 0
  const fetcher = async () => new Response(JSON.stringify({ ok: true, addedWords: [] }), { status: 200, headers: { 'content-type': 'application/json' } })
  const api = createKelmaApi('t', fetcher, { onWordsSaved: () => told++ })
  await api.setWordState('haus', 'new', { from: 'German', to: 'English', videoSettings: {} })
  await api.saveMeaning('haus', 'house', { from: 'German' })
  await api.linkWordToCard({ deck: 'Deutsch', word: 'haus', cardId: '1' })
  await api.deckLinkCards({ decks: ['Deutsch'], language: 'German' })
  assert.equal(told, 3)
})
