import assert from 'node:assert/strict'
import http from 'node:http'
import test from 'node:test'
import { createStudyCard } from '../extension/lib/study-card.js'
import { parseSubtitles } from '../extension/lib/subtitles.js'
import { syncLogin, syncStudyCard } from '../extension/lib/sync-client.js'

test('parses SRT and VTT timestamps, strips cue formatting, skips comments and invalid lines', () => {
  const srt = '\uFEFF1\r\n00:00:01,100 --> 00:00:03,000\r\n<i>Hallo</i>\r\nzweite Zeile\r\n\r\n2\r\n00:00:05,000 --> 00:00:04,000\r\nInvalid'
  assert.deepEqual(parseSubtitles(srt), [{ start: 1.1, end: 3, text: 'Hallo\nzweite Zeile' }])
  assert.deepEqual(parseSubtitles('WEBVTT\n\nNOTE comment\n\ncue-A\n02:00.000 --> 02:02.010 align:start\n<v Speaker>Hi &amp; bye<br>&#x4E16;&#30028;'),
    [{ start: 120, end: 122.01, text: 'Hi & bye\n世界' }])
})

test('escapes untrusted subtitle text but emits review media references', () => {
  const card = createStudyCard({ deck: 'Study', front: '<img>[sound:bad.mp3]', back: 'A&B', scene: { image: 'AAAA', audio: 'BBBB', audioExt: 'webm' } })
  assert.equal(card.note.fields[0], '&lt;img&gt;&#91;sound:bad.mp3&#93;')
  assert.equal(card.media_files.length, 2)
  assert.equal(card.note.fields[1], `A&amp;B<br><img src="${card.media_files[0].filename}"><br>[sound:${card.media_files[1].filename}]`)
  assert.equal(card.card.scheduling.queue, 0)
  assert.ok(Number.isSafeInteger(card.card.card_id))
  assert.deepEqual(createStudyCard({ deck: 'Study', front: 'No AI', back: '' }).media_files, [])
})

test('logs into a custom server and retries an identical card after an ambiguous response', async t => {
  const requests = []
  const card = createStudyCard({ deck: 'Study', front: 'Hallo', back: 'Hello' })
  const server = http.createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks))
    requests.push({ url: req.url, auth: req.headers.authorization, body })
    res.setHeader('content-type', 'application/json')
    if (req.url === '/v2/auth/login') res.end(JSON.stringify({ token: 'mock-token', client_id: 'mock-client' }))
    else if (requests.length === 2) { res.statusCode = 503; res.end('{}') }
    else res.end(JSON.stringify({ note_guid: card.note.guid, deck_name: card.deck_name }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const endpoint = `http://127.0.0.1:${server.address().port}`
  const { token } = await syncLogin(endpoint, 'tester', 'fake-password')
  await assert.rejects(syncStudyCard(endpoint, token, card), { status: 503 })
  assert.equal((await syncStudyCard(endpoint, token, card)).note_guid, card.note.guid)
  assert.equal(requests[1].url, '/v2/immersion/cards')
  assert.equal(requests[1].auth, 'Bearer mock-token')
  assert.deepEqual(requests[1], requests[2])
})

test('a card added: its word and the forms that came with it are new at once, pointing to the word', async () => {
  const { applyAddedWords, connectWords } = await import('../extension/lib/word-store.js')
  const { createWordList } = await import('../extension/lib/words.js')
  const list = createWordList({ hause: { learnStatus: 'ignored', meaning: 'home' } }, 'German')
  const changed = applyAddedWords(list, [{ form: 'Häuser', description: 'plural' }], { status: 'new', rootText: 'Haus', cardId: '42' })
  assert.deepEqual(changed.sort(), ['haus', 'häuser'])
  assert.equal(list.stateOf('Häuser'), 'new')
  assert.equal(list.entry('häuser').formOf, 'haus')
  assert.equal(list.entry('haus').cardId, '42')
  const connect = connectWords('owner', { from: 'German', cardStates: async () => ({ meer: 'young' }) })
  await connect.load().catch(() => {})
  connect.applyAdded([{ form: 'Hause' }], { rootText: 'Haus' })
  assert.equal(connect.list.stateOf('Hause'), 'new')
  assert.equal(connect.list.stateOf('Haus'), 'new')
})
