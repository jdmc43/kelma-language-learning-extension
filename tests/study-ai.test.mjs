import assert from 'node:assert/strict'
import test from 'node:test'
import { generateStudyAi } from '../extension/lib/study-ai.js'
import { createStudyCard } from '../extension/lib/study-card.js'

const common = { token: 'test-credential', text: 'Guten Morgen', from: 'German', to: 'English' }
const json = (value, status = 200) => Response.json(value, { status })

function fake(...responses) {
  const calls = []
  return {
    calls,
    async fetcher(url, request) {
      assert.equal(request.redirect, 'error')
      assert.equal(request.credentials, 'omit')
      calls.push({ url, token: request.headers.authorization, body: JSON.parse(request.body) })
      const response = responses.shift()
      assert.ok(response, 'no unexpected requests or credentials fallback')
      return response
    }
  }
}

test('Kelma routes text and media to the signed-in account endpoints', async () => {
  const { calls, fetcher } = fake(
    json({ translations: ['Good morning'] }),
    json({ content_type: 'image/png', data_base64: 'AAEC' }),
    json({ content_type: 'audio/ogg', data_base64: 'AAEC', attribution: { text: 'Author / CC BY' } })
  )
  const query = { ...common, provider: 'kelma' }
  assert.equal((await generateStudyAi({ ...query, kind: 'translation' }, fetcher)).text, 'Good morning')
  const image = await generateStudyAi({ ...query, kind: 'image' }, fetcher)
  const speech = await generateStudyAi({ ...query, kind: 'speech' }, fetcher)
  assert.deepEqual(calls.map(call => call.url), [
    'https://kelma.tech/async/user/auto-translate',
    'https://kelma.tech/async/user/assistant/review/media',
    'https://kelma.tech/async/user/assistant/review/media'
  ])
  assert.deepEqual(calls[2].body, { kind: 'speech', text: common.text, language: common.from })
  const card = createStudyCard({ deck: 'Test', front: common.text, back: '', scene: { image: 'AAEC' }, generated: { image, speech } })
  assert.equal(card.media_files.length, 3, 'generated attachments coexist with captured media')
  assert.match(card.note.fields[1], /Author \/ CC BY/)
  assert.match(card.note.fields[1], /\[sound:kelma-.*-generated-speech\.ogg\]/)
})

test('OpenRouter calls chat, image and speech with the chosen model and only the personal key', async () => {
  const { calls, fetcher } = fake(
    json({ choices: [{ message: { content: 'Good morning' } }] }),
    json({ choices: [{ message: { images: [{ image_url: { url: 'data:image/webp;base64,AAEC' } }] } }] }),
    new Response(new Uint8Array([0, 1, 2]), { headers: { 'content-type': 'audio/mpeg' } })
  )
  const query = { ...common, provider: 'openrouter', model: 'example/model', voice: 'example-voice' }
  assert.equal((await generateStudyAi({ ...query, kind: 'translation' }, fetcher)).text, 'Good morning')
  assert.equal((await generateStudyAi({ ...query, kind: 'image' }, fetcher)).ext, 'webp')
  assert.equal((await generateStudyAi({ ...query, kind: 'speech', from: '' }, fetcher)).base64, 'AAEC')
  assert.ok(calls.every(call => call.url.startsWith('https://openrouter.ai/api/v1/') && call.token === 'Bearer test-credential'))
  assert.ok(calls.every(call => call.body.model === query.model))
  assert.deepEqual(calls[1].body.modalities, ['image', 'text'])
  assert.equal(calls[2].url, 'https://openrouter.ai/api/v1/audio/speech')
})

test('rejects a locked key, external image URL and provider limits without fallback', async () => {
  const query = { ...common, provider: 'openrouter', kind: 'image', model: 'example/model' }
  await assert.rejects(generateStudyAi({ ...query, token: null }, fake().fetcher), /Unlock/)
  const { calls, fetcher } = fake(
    json({ choices: [{ message: { images: [{ image_url: { url: 'https://other.example/asset' } }] } }] }),
    json({ error: { message: 'Out of credit for test-credential' } }, 402)
  )
  await assert.rejects(generateStudyAi(query, fetcher), /unsupported/)
  await assert.rejects(generateStudyAi(query, fetcher), /402.*\[redacted\]/)
  assert.equal(calls.length, 2)
})
