import assert from 'node:assert/strict'
import test from 'node:test'
await import('../extension/stt-stream.js')
const { createLiveTranscriber, hallucinated, RATE } = globalThis.KelmaLiveTranscriber

// From Kelma Media Helper's tests (live-transcription.test.mjs).

// Audio of `seconds` (speech-like noise, or silence).
const audio = (seconds, loud = true) => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => (loud ? Math.sin(i / 7) * 0.2 : 0))

test('lines are committed once two passes agree and they have settled; the rest is the partial line', async () => {
  // The "model" hears what was said so far: one sentence per 2 s of buffer.
  const said = ['Hallo und willkommen.', 'Ich hätte gern einen Kaffee.', 'Möchtest du Kuchen?']
  const live = createLiveTranscriber({
    // Sentence i is spoken from 0:10 + 2i to 0:12 + 2i; the model hears the buffer.
    transcribe: async (samples, { start }) => {
      const end = start + samples.length / RATE
      return said.map((text, i) => ({ text, from: 10 + i * 2, to: 12 + i * 2 }))
        .filter(line => line.to > start + 0.01 && line.from < end)
        .map(line => ({ text: line.text, start: Math.max(0, line.from - start), end: line.to <= end ? line.to - start : null }))
    }
  })
  let time = 10 // the video starts at 0:10
  const results = []
  for (let n = 0; n < 12; n += 1) {
    time += 0.5
    live.push(audio(0.5), time)
    const result = await live.tick()
    if (result) results.push(result)
  }
  const committed = results.flatMap(result => result.commit)
  assert.deepEqual(committed.map(line => line.text), ['Hallo und willkommen.', 'Ich hätte gern einen Kaffee.'])
  assert.equal(committed[0].start, 10, 'video time')
  assert.equal(committed[1].start, 12)
  assert.equal(results.at(-1).partial.text, 'Möchtest du Kuchen?')
})

test('silence is not transcribed, finishes the line being heard, and invented phrases are dropped', async () => {
  let calls = 0
  const live = createLiveTranscriber({ transcribe: async () => { calls += 1; return [{ text: 'Ja, gern.', start: 0, end: null }, { text: 'Untertitel im Auftrag des ZDF, 2021', start: 1, end: null }] } })
  live.push(audio(1), 1)
  const first = await live.tick()
  assert.equal(first.partial.text, 'Ja, gern.', 'the invented line is dropped')
  live.push(audio(1, false), 2)
  live.push(audio(1, false), 3)
  const quiet = await live.tick()
  assert.equal(calls, 1, 'no pass over silence')
  assert.deepEqual(quiet.commit.map(line => line.text), ['Ja, gern.'])
  assert.equal(hallucinated('Vielen Dank fürs Zuschauen!'), true)
  assert.equal(hallucinated('Vielen Dank und einen schönen Tag noch!'), false)
})

test('a seek starts over', async () => {
  const seen = []
  const live = createLiveTranscriber({ transcribe: async samples => { seen.push(samples.length / RATE); return [] } })
  live.push(audio(1), 20)
  await live.tick()
  live.push(audio(1), 61) // jumped to 1:00
  await live.tick()
  assert.deepEqual(seen, [1, 1], 'the second pass hears only the audio after the jump')
})

test('slow passes never let the delay grow: the line is finished and old audio skipped', async () => {
  const heard = []
  const live = createLiveTranscriber({
    maxBehind: 2.5,
    transcribe: async samples => { heard.push(samples.length / RATE); return [{ text: 'ein langer Satz', start: 0, end: null }] }
  })
  let time = 0
  live.push(audio(1), (time += 1))
  const first = await live.tick()
  assert.equal(first.partial.text, 'ein langer Satz')
  // A slow machine: 5 s of audio arrived while that pass ran.
  for (let n = 0; n < 20; n += 1) live.push(audio(0.25), (time += 0.25))
  const second = await live.tick()
  assert.ok(heard[1] <= 1.6, `the pass reads only the newest audio (${heard[1]} s), not all 6 s`)
  assert.deepEqual(second.commit.map(line => line.text), ['ein langer Satz'], 'the line being heard is finished')
  assert.equal(second.behind, 0)
  // Audio that arrives during a pass is reported as delay.
  const slow = createLiveTranscriber({ transcribe: async () => { slow.push(audio(0.8), 2.8); return [] } })
  slow.push(audio(2), 2)
  const result = await slow.tick()
  assert.ok(Math.abs(result.behind - 0.8) < 0.01, `behind ${result.behind}`)
})

test('the sheet says how well live subtitles are expected to work, per language', async () => {
  const { liveQuality, whisperLanguage } = await import('../extension/lib/live-subtitles.js')
  assert.equal(liveQuality('German').level, 'good')
  assert.equal(liveQuality('Arabic').level, 'rough')
  assert.equal(liveQuality('Arabic', 'Moroccan').level, 'poor')
  assert.equal(liveQuality('Swahili').level, 'poor')
  assert.equal(whisperLanguage('Cantonese'), 'zh')
  assert.equal(whisperLanguage('Klingon'), '')
})
