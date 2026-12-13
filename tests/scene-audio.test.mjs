import assert from 'node:assert/strict'
import test from 'node:test'
import { cutSamples, decodedPosition, tappedLineAudio } from '../extension/lib/scene-audio.js'

test('where a media second falls in a decoded file: from its first sample, or on the stream’s own clock', () => {
  const file = { from: 600, to: 660, offset: 0 }
  assert.equal(decodedPosition(612.5, file, 60), 12.5) // decoded from the first sample
  assert.equal(decodedPosition(612.5, file, 660), 612.5) // the decoder kept the stream's clock
  assert.equal(decodedPosition(12.5, { from: 10, to: 20, offset: 5 }, 10), 2.5)
})

test('samples cut, mixed to mono and brought down to 24 kHz', () => {
  const left = Float32Array.from({ length: 48000 }, () => 0.5)
  const right = Float32Array.from({ length: 48000 }, () => -0.5)
  const mono = cutSamples([left, right], 48000, 0.25, 0.75)
  assert.equal(mono.length, 12000)
  assert.equal(mono[100], 0)
  const one = cutSamples([left], 48000, 0, 0.5)
  assert.equal(one.length, 12000)
  assert.equal(one[5], Math.trunc(0.5 * 0x7fff))
  assert.equal(cutSamples([left], 48000, 2, 3).length, 0)
})

test('a line cut out of the downloaded files, across two of them', async () => {
  // Two files: media 10–12 s and 12–14 s, each decoded from its first sample; a 1 kHz… level per file.
  const tapAudio = [
    { data: btoa('A'), offset: 0, from: 10, to: 12 },
    { data: btoa('B'), offset: 0, from: 12, to: 14 },
    { data: btoa('C'), offset: 0, from: 30, to: 32 }
  ]
  const decoded = []
  const decode = async buffer => {
    const tag = String.fromCharCode(new Uint8Array(buffer)[0])
    decoded.push(tag)
    const level = tag === 'A' ? 0.25 : 0.75
    const data = Float32Array.from({ length: 48000 * 2 }, () => level)
    return { numberOfChannels: 1, sampleRate: 48000, duration: 2, getChannelData: () => data }
  }
  const line = await tappedLineAudio({ tapAudio, lineStart: 11.5, lineEnd: 12.5 }, { decode, before: 0, after: 0 })
  assert.deepEqual(decoded, ['A', 'B']) // the far file isn't touched
  assert.equal(line.audioMime, 'audio/wav')
  assert.ok(Math.abs(line.seconds - 1) < 0.01)
  const bytes = Uint8Array.from(atob(line.audio), c => c.charCodeAt(0))
  const view = new DataView(bytes.buffer)
  assert.ok(Math.abs(view.getInt16(44 + 100 * 2, true) / 32767 - 0.25) < 0.01) // from the first file
  assert.ok(Math.abs(view.getInt16(bytes.length - 200, true) / 32767 - 0.75) < 0.01) // then the second
  assert.equal(await tappedLineAudio({ tapAudio: [], lineStart: 1, lineEnd: 2 }, { decode }), null)
})
