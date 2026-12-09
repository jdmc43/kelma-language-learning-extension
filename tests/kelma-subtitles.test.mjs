import assert from 'node:assert/strict'
import test from 'node:test'
import { generateKelmaSubtitles, youtubeSource } from '../extension/lib/kelma-subtitles.js'

const video = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=100'
const sourceKey = 'youtube:dQw4w9WgXcQ'
const subtitle = '1\n00:00:01,000 --> 00:00:03,000\nHallo'
const token = 'test-only-token'
const instant = async () => {}

test('YouTube input is canonicalized and does not forward other URLs or parameters', () => {
  const expected = { sourceKey, youtubeUrl: video.split('&')[0] }
  assert.deepEqual(youtubeSource(video), expected)
  assert.deepEqual(youtubeSource('https://youtu.be/dQw4w9WgXcQ?si=tracking'), expected)
  for (const url of ['https://example.com/?v=dQw4w9WgXcQ', 'https://www.youtube.com.evil.example/watch?v=dQw4w9WgXcQ', 'http://www.youtube.com/watch?v=dQw4w9WgXcQ']) {
    assert.equal(youtubeSource(url), null)
  }
})

test('starts a Kelma transcription, reports progress, and reads returned subtitles', async () => {
  const responses = [{ genId: 'job-1' }, { status: 'running', progress: 30, message: 'Listening' }, { status: 'done', srt: subtitle }]
  const calls = []
  const progress = []
  const srt = await generateKelmaSubtitles({ token, address: video, model: 'darija', language: 'ja', onProgress: entry => progress.push(entry) }, {
    delay: instant,
    fetcher: async (url, init) => { calls.push({ url, ...init }); return Response.json(responses.shift()) }
  })
  assert.equal(srt, subtitle)
  assert.deepEqual(progress, [{ progress: 30, message: 'Listening' }])
  assert.deepEqual(JSON.parse(calls[0].body), { sourceKey, youtubeUrl: video.split('&')[0], method: 'speech', model: 'darija', language: '', languageName: '' })
  assert.equal(calls.length, 3)
  assert.match(calls[1].url, /^https:\/\/kelma\.tech\/async\/user\/generate-subtitles\/status\?genId=job-1$/)
  assert.ok(calls.every(call => call.headers.authorization === `Bearer ${token}` && call.redirect === 'error'))
})

test('uploads local video for picture subtitles and surfaces an account refusal', async () => {
  const file = new File(['fixture'], 'fixture.mp4', { type: 'video/mp4' })
  await assert.rejects(generateKelmaSubtitles({ token, file, method: 'picture', model: 'ignored', language: 'ja', languageName: 'Japanese' }, {
    fetcher: async (url, init) => {
      assert.equal(url, 'https://kelma.tech/async/user/generate-subtitles')
      assert.equal(init.body.get('method'), 'picture')
      assert.equal(init.body.get('model'), '')
      assert.equal(init.body.get('file').name, file.name)
      assert.equal(init.body.get('languageName'), 'Japanese')
      return Response.json({ error: 'Payment required' }, { status: 402 })
    }
  }), /requires eligible paid or granted access/)
})
