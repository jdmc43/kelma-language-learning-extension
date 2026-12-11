import assert from 'node:assert/strict'
import test from 'node:test'
import { alignTranslations, createLineTranslator } from '../extension/lib/line-translations.js'
import { translateLines } from '../extension/lib/study-ai.js'

test('a track in the learner’s language is matched to the lines by time', () => {
  const cues = [{ start: 0, end: 2, text: 'Das Haus' }, { start: 2, end: 5, text: 'ist groß' }, { start: 8, end: 9, text: 'Ende' }]
  const english = [
    { start: 0.1, end: 1.9, text: 'The house' },
    { start: 2.2, end: 3, text: 'is' },
    { start: 3, end: 4.9, text: 'big' },
    { start: 5.5, end: 7, text: '(music)' }
  ]
  assert.deepEqual(alignTranslations(cues, english), ['The house', 'is big', ''])
})

test('lines are translated in batches of twelve, once each', async () => {
  const asked = []
  const updates = []
  const translator = createLineTranslator({
    source: () => ({ lines: async texts => { asked.push(texts.length); return texts.map(text => text.toUpperCase()) } }),
    onUpdate: fresh => updates.push(Object.keys(fresh).length)
  })
  translator.reset(Array.from({ length: 30 }, (_, i) => ({ text: `line ${i}` })))
  await translator.request(0, 20)
  await translator.request(5, 25)
  assert.deepEqual(asked, [12, 8, 5])
  assert.equal(translator.get(3), 'LINE 3')
  assert.equal(translator.fill(['x', '', 'y']), 0, 'lines already known keep their translation')
  assert.deepEqual(updates, [12, 8, 5])
})

test('a failed batch is asked again later, not lost', async () => {
  let fail = true
  const translator = createLineTranslator({
    source: () => ({ lines: async texts => { if (fail) throw new Error('offline'); return texts } }),
    onUpdate: () => {}
  })
  translator.reset([{ text: 'a' }, { text: 'b' }])
  await assert.rejects(translator.request(0, 2), /offline/)
  fail = false
  await translator.request(0, 2)
  assert.equal(translator.get(1), '', 'paused for a while after an error')
})

test('OpenRouter translates subtitle lines, one answer per line', async () => {
  const fetcher = answer => async (url, init) => {
    const body = JSON.parse(init.body)
    assert.match(body.messages[0].content, /German subtitle line/)
    return Response.json({ choices: [{ message: { content: answer } }] })
  }
  const options = { token: 'sk-or-test', model: 'some/model', lines: ['Das Haus.', 'Ist groß.'], from: 'German', to: 'English' }
  assert.deepEqual(await translateLines(options, fetcher('["The house.", "Is big."]')), ['The house.', 'Is big.'])
  assert.deepEqual(await translateLines(options, fetcher('["The house."]')), ['', ''])
})
