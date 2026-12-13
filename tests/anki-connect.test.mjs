import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CONNECT_DEFAULT_URL, ConnectError, buildNote, cardState, cleanMapping, createConnect, fieldText, guessFields,
  kelmaNoteType, latestNote, normalizeConnectUrl, partHtml, wordQuery, wordStates
} from '../extension/lib/anki-connect.js'

test('KelmaConnect’s address: http(s) only, port 8765 unless given', () => {
  assert.equal(normalizeConnectUrl(''), '')
  assert.equal(normalizeConnectUrl('127.0.0.1'), CONNECT_DEFAULT_URL)
  assert.equal(normalizeConnectUrl('http://localhost:8766/'), 'http://localhost:8766')
  assert.equal(normalizeConnectUrl('localhost:9000'), 'http://localhost:9000')
  assert.equal(normalizeConnectUrl('https://anki.example.org'), 'https://anki.example.org')
  assert.equal(normalizeConnectUrl('ftp://x'), '')
  assert.equal(normalizeConnectUrl('http://user:pw@127.0.0.1'), '')
})

test('actions: version 6, the key when there is one, errors in words', async () => {
  const sent = []
  const reply = (body, status = 200) => ({ status, ok: status < 300, json: async () => body })
  let next = reply({ result: ['Default', 'Deutsch'], error: null })
  const connect = createConnect({ url: CONNECT_DEFAULT_URL, key: 'k1', fetcher: async (url, init) => { sent.push([url, JSON.parse(init.body)]); return next } })
  assert.deepEqual(await connect.deckNames(), ['Default', 'Deutsch'])
  assert.deepEqual(sent[0], [CONNECT_DEFAULT_URL, { action: 'deckNames', version: 6, params: {}, key: 'k1' }])
  next = reply({ result: null, error: 'Kelma Review is asking whether chrome-extension://abc may use KelmaConnect. Choose Allow there, then try again.' })
  await assert.rejects(connect.modelNames(), error => error instanceof ConnectError && error.code === 'permission')
  next = reply({ result: null, error: 'cannot create note because it is a duplicate' })
  await assert.rejects(connect.addNote({}), /duplicate/)
  next = reply({ result: { permission: 'granted', requireApikey: false, version: 6 }, error: null })
  assert.deepEqual(await connect.requestPermission(), { requireKey: false, version: 6 })
  const down = createConnect({ url: CONNECT_DEFAULT_URL, fetcher: async () => { throw new TypeError('Failed to fetch') } })
  await assert.rejects(down.version(), error => error.code === 'unreachable' && /Neither Kelma Review nor Anki is answering/.test(error.message))
  const other = createConnect({ url: CONNECT_DEFAULT_URL, fetcher: async () => reply({ hello: 1 }) })
  await assert.rejects(other.version(), error => error.code === 'protocol')
})

test('fields: guessed from their names; Basic gets the word in front and the rest behind', () => {
  assert.deepEqual(guessFields(['Expression', 'Reading', 'Meaning', 'Sentence-Audio', 'Picture', 'Sentence-English']), {
    sentence: 'Expression', reading: 'Reading', meaning: 'Meaning', audio: 'Sentence-Audio', picture: 'Picture', translation: 'Sentence-English'
  })
  assert.deepEqual(guessFields(['Front', 'Back']), { word: 'Front', meaning: 'Back', sentence: 'Back', picture: 'Back', audio: 'Back' })
  assert.deepEqual(cleanMapping({ word: 'Front', audio: 'Gone', bogus: 'Back' }, ['Front', 'Back']), { word: 'Front' })
})

test('a note: parts in their fields (shared fields line by line), the word bold in the line, media attached', () => {
  assert.equal(partHtml('sentence', 'Das Haus <ist> groß.', { word: 'haus' }), 'Das <b>Haus</b> &lt;ist&gt; groß.')
  const note = buildNote({
    deck: 'Deutsch', model: 'Basic', mapping: { word: 'Front', meaning: 'Back', sentence: 'Back', audio: 'Back', picture: 'Back' },
    values: { word: 'Haus', meaning: 'house', sentence: 'Das Haus ist groß.' },
    media: { audio: { data: 'UklG', ext: 'wav' }, picture: { data: '/9j/', ext: 'jpg' } },
    tags: ['kelma', 'my tag'], now: 36 ** 3
  })
  assert.deepEqual(note.fields, { Front: 'Haus', Back: 'house<br>Das <b>Haus</b> ist groß.' })
  assert.deepEqual(note.audio, [{ data: 'UklG', filename: 'kelma-Haus-1000.wav', fields: ['Back'] }])
  assert.deepEqual(note.picture, [{ data: '/9j/', filename: 'kelma-Haus-1000.jpg', fields: ['Back'] }])
  assert.deepEqual(note.tags, ['kelma', 'my_tag'])
  assert.equal(note.options.allowDuplicate, false)
  assert.throws(() => buildNote({ deck: 'D', model: 'Basic', mapping: {}, values: { word: 'x' } }), /empty/)
  assert.throws(() => buildNote({ deck: '', model: 'Basic', mapping: { word: 'Front' }, values: { word: 'x' } }), /deck/)
})

test('word states from cards: the best-known card of each word field’s word', () => {
  assert.equal(cardState({ type: 0 }), 'new')
  assert.equal(cardState({ type: 3, interval: 40 }), 'learning')
  assert.equal(cardState({ type: 2, interval: 20 }), 'young')
  assert.equal(cardState({ type: 2, interval: 21 }), 'mature')
  assert.equal(fieldText('<b>漢字</b>[かんじ] [sound:a.mp3]'), '漢字')
  assert.equal(fieldText(' 日本[にほん]語[ご]'), '日本語')
  const cards = [
    { type: 0, fields: { Word: { value: 'das Haus' } } },
    { type: 2, interval: 30, fields: { Word: { value: '<i>Haus</i>; Häuser' } } },
    { type: 2, interval: 3, fields: { Word: { value: 'Haus' } } },
    { type: 2, interval: 90, queue: -1, fields: { Word: { value: 'gehen' } } },
    { type: 1, fields: { Word: { value: '' } } }
  ]
  assert.deepEqual(wordStates(cards, { fields: ['Word'] }), { 'das haus': 'new', haus: 'mature', gehen: 'mature' })
  assert.deepEqual(wordStates(cards, { fields: ['Word'], suspended: 'ignore' }).gehen, 'ignore')
  assert.equal(wordQuery(['Word', 'Expression'], ['Deutsch::Film']), '("Word:_*" OR "Expression:_*") (deck:"Deutsch::Film")')
})

test('the note added last; Kelma’s own note type', () => {
  assert.equal(latestNote([{ noteId: 9, mod: 100 }, { noteId: 1, mod: 300 }, { noteId: 5, mod: 300 }]).noteId, 5)
  assert.equal(latestNote([]), null)
  const model = kelmaNoteType()
  assert.equal(model.modelName, 'Kelma Sentence')
  assert.ok(model.inOrderFields.includes('Audio') && model.cardTemplates[0].Back.includes('{{Picture}}'))
})
