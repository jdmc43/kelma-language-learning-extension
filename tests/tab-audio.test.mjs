import assert from 'node:assert/strict'
import test from 'node:test'
import { cutChunks, playedWindow, wavBase64 } from '../extension/lib/tab-audio.js'

test('when a line last played straight through: the clock at its start and end', () => {
  // Played 10 → 14 s from t=1000 ms; seeked back to 11 at t=6000 and played to 13.
  const samples = []
  for (let t = 0; t <= 4000; t += 250) samples.push([1000 + t, 10 + t / 1000, 1])
  samples.push([5200, 14, 0]) // paused
  for (let t = 0; t <= 2000; t += 250) samples.push([6000 + t, 11 + t / 1000, 1])
  assert.deepEqual(playedWindow(samples, 11.5, 12.5), { from: 6500, to: 7500 }) // the latest time it played
  assert.deepEqual(playedWindow(samples, 13.2, 13.8), { from: 4200, to: 4800 }) // only the first run reached it
  assert.equal(playedWindow(samples, 14.5, 15), null) // never played
  // At 1.5×: media moves faster than the clock.
  const fast = [0, 1, 2, 3, 4].map(i => [i * 1000, 20 + i * 1.5, 1.5])
  assert.deepEqual(playedWindow(fast, 21.5, 23), { from: 1000, to: 2000 })
})

test('chunks cut between two times, gaps left silent', () => {
  const rate = 10
  const chunks = [
    { wall: 0, samples: Int16Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) },
    { wall: 1000, samples: Int16Array.from([11, 12, 13, 14, 15, 16, 17, 18, 19, 20]) },
    { wall: 3000, samples: Int16Array.from([31, 32, 33]) }
  ]
  assert.deepEqual([...cutChunks(chunks, 500, 1500, rate)], [6, 7, 8, 9, 10, 11, 12, 13, 14, 15])
  assert.deepEqual([...cutChunks(chunks, 1800, 3200, rate)], [19, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 31, 32])
  assert.equal(cutChunks(chunks, 5000, 6000, rate), null)
})

test('WAV: a RIFF header and 16-bit samples', () => {
  const bytes = Uint8Array.from(atob(wavBase64(Int16Array.from([0, 1000, -1000]), 24000)), c => c.charCodeAt(0))
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'RIFF')
  assert.equal(String.fromCharCode(...bytes.slice(8, 12)), 'WAVE')
  const view = new DataView(bytes.buffer)
  assert.equal(view.getUint32(24, true), 24000)
  assert.equal(view.getUint32(40, true), 6)
  assert.equal(view.getInt16(46, true), 1000)
  assert.equal(view.getInt16(48, true), -1000)
})

test('the worklet: mono, brought down to 24 kHz, in 100 ms chunks that know their first frame', async () => {
  const { readFile } = await import('node:fs/promises')
  const posted = []
  let Processor
  const scope = {
    sampleRate: 48000,
    currentFrame: 0,
    AudioWorkletProcessor: class { constructor() { this.port = { postMessage: message => posted.push(message) } } },
    registerProcessor: (name, value) => { Processor = value }
  }
  const source = await readFile(new URL('../extension/tab-audio-worklet.js', import.meta.url), 'utf8')
  // eslint-disable-next-line no-new-func
  new Function('scope', `with (scope) {\n${source}\n}`)(scope)
  const processor = new Processor({ processorOptions: { rate: 24000 } })
  // 0.25 s of a full-scale square wave in stereo, 128 frames at a time.
  for (let block = 0; block < 48000 / 4 / 128; block++) {
    const left = Float32Array.from({ length: 128 }, (_, i) => (((block * 128 + i) >> 4) % 2 ? 1 : -1))
    scope.currentFrame = block * 128
    processor.process([[left, left]])
  }
  assert.equal(posted.length, 2)
  assert.equal(posted[0].samples.length, 2400)
  assert.equal(posted[1].frame, 4800)
  assert.equal(Math.max(...posted[0].samples), 32767)
  assert.equal(Math.min(...posted[0].samples), -32768)
})
