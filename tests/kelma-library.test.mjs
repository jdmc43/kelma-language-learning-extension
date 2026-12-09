import assert from 'node:assert/strict'
import test from 'node:test'
import { ensureLibrarySource, libraryLink, saveLibrarySubtitles, uploadLibraryVideo } from '../extension/lib/kelma-library.js'
import { cuesToSrt, parseSubtitles } from '../extension/lib/subtitles.js'

const token = 'test-token'
const prefix = 'https://kelma.tech/async/user'
const json = Response.json

function mock(handler) {
  return async (url, init) => {
    assert.ok(url.startsWith(prefix))
    assert.equal(init.headers.authorization, `Bearer ${token}`)
    assert.equal(init.redirect, 'error')
    return handler(url.slice(prefix.length), init)
  }
}

test('uploading captions adds the video link and stores SRT under its canonical key', async () => {
  const source = libraryLink({ url: 'https://youtu.be/dQw4w9WgXcQ?t=30', title: 'A video' })
  const cues = parseSubtitles('WEBVTT\n\n00:01.200 --> 00:03.400\nHi &amp; bye')
  const srtText = cuesToSrt(cues)
  assert.equal(srtText, '1\n00:00:01,200 --> 00:00:03,400\nHi &amp; bye\n')
  const calls = []
  await saveLibrarySubtitles({ token, source, srtText }, mock((path, init) => {
    calls.push(path)
    if (path === '/get-video-library') return json({ sources: [] })
    if (path === '/upsert-video-source') {
      assert.deepEqual(JSON.parse(init.body), { source: { kind: 'url', value: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', label: 'A video' } })
      return json({ source })
    }
    assert.deepEqual(JSON.parse(init.body), { sourceKey: 'youtube:dQw4w9WgXcQ', source: 'file', srtText })
    return json({ ok: true })
  }))
  assert.deepEqual(calls, ['/get-video-library', '/upsert-video-source', '/set-video-subtitles'])
  assert.throws(() => libraryLink({ url: 'file:///demo.mp4' }), /original local media file/)
})

test('an alternate YouTube URL reuses the existing entry without rewriting it', async () => {
  const existing = { id: 'saved', value: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=13', label: 'My custom title' }
  const saved = await ensureLibrarySource({ token, source: libraryLink({ url: 'https://youtu.be/dQw4w9WgXcQ' }) }, mock(path => {
    assert.equal(path, '/get-video-library')
    return json({ sources: [existing] })
  }))
  assert.deepEqual(saved, existing)
})

test('local video upload finds the newly processed cloud item, not an existing same-name video', async () => {
  const file = new File(['bytes'], 'demo.mp4')
  const previous = { id: 'old', originalName: file.name, sizeBytes: file.size }
  const fresh = { ...previous, id: 'new' }
  let statuses = 0
  const offsets = []
  const result = await uploadLibraryVideo({ token, file }, { delay: async () => {}, fetcher: mock(async (path, init) => {
    if (path === '/instance-storage/status') {
      statuses++
      if (statuses === 1) return json({ videos: [previous] })
      if (statuses === 2) return json({ currentUpload: { id: 'upload', phase: 'transcoding' }, videos: [previous] })
      return json({ videos: [previous, fresh] })
    }
    if (path.endsWith('/init')) return json({ uploadId: 'upload', chunkSizeBytes: 3 })
    if (path.includes('/chunk?')) {
      const offset = Number(new URLSearchParams(path.split('?')[1]).get('offset'))
      offsets.push(offset)
      assert.equal(await init.body.get('chunk').text(), offset === 0 ? 'byt' : 'es')
      return json({ receivedBytes: Math.min(offset + 3, file.size) })
    }
    assert.equal(path, '/instance-storage/upload-video/complete')
    return json({ accepted: true })
  }) })
  assert.deepEqual(offsets, [0, 3])
  assert.deepEqual(result, fresh)
})

test('a free account is told when a local media upload requires hosted storage access', async () => {
  await assert.rejects(uploadLibraryVideo({ token, file: new File(['bytes'], 'demo.mp4') }, { fetcher: mock(path => {
    assert.equal(path, '/instance-storage/status')
    return json({ error: 'Payment required' }, { status: 402 })
  }) }), /requires eligible paid or granted access/)
})
