import { test } from 'node:test'
import assert from 'node:assert/strict'
import { kelmaModelWords } from '../extension/lib/word-store.js'

// A Kelma API: the old word list (get_known_words) and the new model's /user/words/*.
function fakeKelma({ enabled = true } = {}) {
  let states = { 'de:Haus': 'memorizing' }
  const saved = []
  return {
    saved,
    knownWords: async () => ({ 'der hund': { learnStatus: 'learning' }, haus: { learnStatus: 'young', meaning: 'house' } }),
    setWordState: async (key, state) => { saved.push([key, state]); states = { ...states, 'de:Katze': 'stable' }; return { addedWords: [] } },
    saveMeaning: async () => ({}),
    translations: async () => [],
    words: async (method, path, body) => {
      if (path.startsWith('/user/words/states')) return { enabled, states: enabled ? states : {}, cursor: 'c1' }
      if (path.startsWith('/user/words/resolve')) {
        return { words: body.lines.flatMap(line => line.split(' ')).map(text => ({ text, lemma: `de:${text}`, name: text === 'John', candidates: [{ id: { Häusern: 'de:Haus' }[text] || `de:${text}`, confidence: 0.97 }] })) }
      }
      if (path.startsWith('/user/words/changes')) return { cursor: 'c2', states: { 'de:Katze': states['de:Katze'] || null } }
      throw new Error(path)
    }
  }
}

test('a Kelma account on the new model: the API\'s states and dots; phrases and meanings as before', async () => {
  const api = fakeKelma()
  const words = kelmaModelWords(api, { from: 'German', to: 'English', videoSettings: {} })
  await words.load()
  assert.ok(words.model, 'on the new model')
  await words.resolve(['John sah die Häusern', 'Katze'])
  assert.equal(words.list.stateOf('Häusern'), 'young', 'its lemma\'s state, in the old names')
  assert.equal(words.model.dotOf('Katze'), true)
  assert.equal(words.model.dotOf('John'), false)
  assert.equal(words.list.entry('haus')?.meaning, 'house', 'meanings from the word list')
  assert.equal(words.list.phrases().states.get('der hund'), 'learning', 'phrases from the word list')

  words.applyAdded([{ form: 'Katze' }], { rootText: 'Katze', status: 'new' })
  assert.equal(words.list.stateOf('Katze'), 'new', 'a card just made shows at once')
  await words.setState('Katze', 'mature')
  assert.deepEqual(api.saved, [['katze', 'mature']], 'saved through Kelma as before')
  assert.equal(words.list.stateOf('Katze'), 'mature', 'and the API\'s change follows')
})

test('a Kelma account not on the new model yet: exactly as before', async () => {
  const words = kelmaModelWords(fakeKelma({ enabled: false }), { from: 'German', to: 'English', videoSettings: {} })
  await words.load()
  assert.equal(words.model, null)
  assert.equal(words.list.stateOf('haus'), 'young', 'from the word list')
  await words.resolve(['Haus'])
})
