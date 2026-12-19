// Subtitles in both scripts: the Arabic line studied, the Latin one its romanization (the video's own, word by word).
import assert from 'node:assert/strict'
import test from 'node:test'
import { alignRoman, cueLines, cueScripts, ownRomanizations, withRomanLines } from '../extension/lib/both-scripts.js'
import { cuesToSrt, parseSubtitles } from '../extension/lib/subtitles.js'

test('a cue by script, and back to SRT with the romanization under its line', () => {
  assert.deepEqual(cueScripts('وكاين لي كتبدل\nU kayn lli katbeddel', true), { text: 'وكاين لي كتبدل', roman: 'U kayn lli katbeddel' })
  assert.deepEqual(cueScripts('U kayn lli', true), { text: 'U kayn lli', roman: '' }, 'romanized only: as it is')
  assert.deepEqual(cueScripts('Hola\nqué tal', false), { text: 'Hola\nqué tal', roman: '' })
  const cues = withRomanLines(parseSubtitles('1\n00:00:01,000 --> 00:00:03,000\nوكاين لي\nU kayn lli\n'), true)
  assert.deepEqual(cues, [{ start: 1, end: 3, text: 'وكاين لي', roman: 'U kayn lli' }])
  assert.equal(cueLines(cues[0]), 'وكاين لي\nU kayn lli')
  assert.equal(cuesToSrt(cues), '1\n00:00:01,000 --> 00:00:03,000\nوكاين لي\nU kayn lli\n')
})

test('the video\'s own romanization of each word, where the lines line up', () => {
  assert.deepEqual(alignRoman(['وكاين', 'لي', 'عام'], 'U kayn lli 3am'), ['U kayn', 'lli', '3am'])
  assert.equal(alignRoman(['وكاين', 'لي', 'عام'], 'kayn 3am'), null)
  const own = ownRomanizations([{ text: 'وكاين لي عام.', roman: 'U kayn lli 3am.' }, { text: 'عام', roman: 'other' }], word => word.replace(/[.]/g, ''))
  assert.deepEqual(own, { 'وكاين': 'U kayn', 'لي': 'lli', 'عام': '3am' })
})
