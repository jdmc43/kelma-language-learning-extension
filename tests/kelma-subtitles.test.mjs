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

test('generates picture subtitles for the actual library cloud ID and polls the cloud job', async () => {
  const calls = []
  const cloudId = 'video-id'
  const answer = await generateKelmaSubtitles({ token, cloudId, method: 'picture', model: 'ignored', language: 'ja', languageName: 'Japanese' }, {
    delay: instant,
    fetcher: async (url, init) => {
      calls.push({ url, body: init.body })
      return Response.json(calls.length === 1 ? { genId: 'job-2' } : { status: 'done', srt: subtitle })
    }
  })
  assert.equal(answer, subtitle)
  assert.equal(calls[0].url, 'https://kelma.tech/async/user/instance-storage/video-id/generate-subtitles')
  assert.deepEqual(JSON.parse(calls[0].body), { sourceKey: 'file:cloud:video-id', method: 'picture', model: '', language: 'ja', languageName: 'Japanese' })
  assert.equal(calls[1].url, 'https://kelma.tech/async/user/instance-storage/subtitle-generation/status?genId=job-2')
})
