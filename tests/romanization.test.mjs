import assert from 'node:assert/strict'
import test from 'node:test'
import { fromKelmaTransliteration, toKelmaTransliteration, createRomanizer, forgetOldRomanizations, matchCase, romanizable, romanizationMode, romanizationPreference, romanizeLine, usesLatinScript } from '../extension/lib/romanization.js'
import { textParts, wordKey } from '../extension/lib/words.js'


test('romanization is on, under each word, until the learner changes it', () => {
  assert.deepEqual(romanizationPreference(undefined), { on: true, style: 'both', off: [] })
  assert.deepEqual(romanizationPreference({ on: false, style: 'romanized' }), { on: false, style: 'romanized', off: [] })
  assert.deepEqual(romanizationPreference({ style: 'nonsense' }), { on: true, style: 'both', off: [] })
})

test('romanization can be off for one language; a Kelma account shares kelma.tech’s setting', () => {
  const pref = romanizationPreference({ off: ['Japanese', 'ar', 'ar'] })
  assert.deepEqual(pref.off, ['ja', 'ar'])
  assert.equal(romanizationMode(pref, 'Japanese'), 'off')
  assert.equal(romanizationMode(pref, 'Russian'), 'both')
  assert.deepEqual(fromKelmaTransliteration('romanized', pref), { on: true, style: 'romanized', off: ['ja', 'ar'] })
  assert.deepEqual(fromKelmaTransliteration('off', pref), { on: false, style: 'both', off: ['ja', 'ar'] })
  assert.equal(fromKelmaTransliteration(undefined, pref), pref)
  assert.equal(toKelmaTransliteration({ on: false, style: 'romanized' }), 'off')
  assert.equal(toKelmaTransliteration({ on: true, style: 'romanized' }), 'romanized')
})

test('romanization applies to languages written in another script', () => {
  const on = romanizationPreference()
  assert.equal(romanizationMode(on, 'Japanese'), 'both')
  assert.equal(romanizationMode(on, 'ru'), 'both')
  assert.equal(romanizationMode({ on: true, style: 'romanized' }, 'Arabic'), 'romanized')
  assert.equal(romanizationMode(on, 'German'), 'off')
  assert.equal(romanizationMode(on, ''), 'off')
  assert.equal(romanizationMode({ on: false, style: 'both' }, 'Korean'), 'off')
  assert.equal(usesLatinScript('Serbian'), false)
  assert.equal(romanizable('привет'), true)
  assert.equal(romanizable('Beograd'), false)
  assert.equal(romanizable('2024'), false)
})

test('a line reads in Latin letters once all its words are known', () => {
  const parts = textParts('Привет, мир! OK')
  const known = { привет: 'privet', мир: 'mir' }
  assert.equal(romanizeLine(parts, word => known[wordKey(word)]), 'Privet, mir! OK')
  assert.equal(romanizeLine(parts, word => (wordKey(word) === 'мир' ? undefined : known[wordKey(word)])), '')
  // A word that got no answer keeps its script; the rest still read.
  assert.equal(romanizeLine(parts, word => (wordKey(word) === 'мир' ? '' : known[wordKey(word)])), 'Privet, мир! OK')
  assert.equal(romanizeLine(textParts('今日は、いい天気。'), word => ({ 今日は: 'kyō wa', いい天気: 'ii tenki' })[word]), 'kyō wa, ii tenki.')
})

test('romanization keeps the word’s capitals', () => {
  assert.equal(matchCase('Это', 'eto'), 'Eto')
  assert.equal(matchCase('США', 'ssha'), 'SSHA')
  assert.equal(matchCase('дом', 'dom'), 'dom')
  assert.equal(matchCase('بيت', 'bayt'), 'bayt')
  assert.equal(matchCase('Я', 'ya'), 'Ya')
})

test('the romanizer remembers words, asks once, and batches requests', async () => {
  const asked = []
  const updates = []
  const romanizer = createRomanizer({
    source: () => ({ words: async list => { asked.push(list); return Object.fromEntries(list.map(word => [word, `r-${word}`])) } }),
    onUpdate: fresh => updates.push(fresh)
  })
  await romanizer.setLanguage('Russian')
  const many = Array.from({ length: 70 }, (_, i) => `слово${i}`)
  await romanizer.request(['Beograd', ...many, ...many])
  assert.deepEqual(asked.map(list => list.length), [60, 10], 'Latin and repeated words are not asked')
  assert.equal(romanizer.get('слово3'), 'r-слово3')
  assert.equal(updates.length, 1)
  await romanizer.request(many)
  assert.equal(asked.length, 2, 'known words are not asked again')
  assert.deepEqual(romanizer.pick(['слово1', 'нет']), { слово1: 'r-слово1' })
})

test('the romanizations an AI wrote before are removed from this browser', async () => {
  const removed = []
  await forgetOldRomanizations(async keys => { removed.push(...keys) })
  assert.ok(removed.includes('lle.roman:ru') && removed.includes('lle.roman:ja') && removed.includes('lle.roman:zh'))
})

test('a whole track is romanized in one request', async () => {
  const calls = []
  const romanizer = createRomanizer({
    source: () => ({
      words: async list => { calls.push(['words', list]); return {} },
      all: async (list, language) => { calls.push(['all', list, language]); return { мир: 'mir', огонь: '' } }
    })
  })
  await romanizer.setLanguage('Russian')
  await romanizer.request(['мир', 'огонь'], { whole: true })
  assert.deepEqual(calls, [['all', ['мир', 'огонь'], 'Russian']])
  assert.equal(romanizer.lookup('мир'), 'mir')
  assert.equal(romanizer.lookup('огонь'), '', 'no answer: given up on, not asked again')
  assert.equal(romanizer.lookup('вода'), undefined)
})

test('a failed request pauses romanization and can be retried', async () => {
  let fail = true
  const romanizer = createRomanizer({
    source: () => ({ words: async list => { if (fail) throw new Error('offline'); return Object.fromEntries(list.map(word => [word, 'x'])) } })
  })
  await romanizer.setLanguage('Greek')
  await assert.rejects(romanizer.request(['νερό']), /offline/)
  fail = false
  assert.deepEqual(await romanizer.request(['νερό']), {}, 'paused after an error')
  romanizer.retry()
  assert.deepEqual(await romanizer.request(['νερό']), { νερό: 'x' })
})

test('a Latin-script language needs no romanizer requests', async () => {
  let asked = 0
  const romanizer = createRomanizer({ source: () => ({ words: async () => { asked++; return {} } }) })
  await romanizer.setLanguage('German')
  await romanizer.request(['Haus'])
  assert.equal(asked, 0)
})

test('Kelma\'s romanization, worked out here: the rules, and a word list\'s readings where they need one', async () => {
  const { browserLexicon } = await import('../extension/lib/own-words.js')
  const asked = []
  const net = { language: 'zh', rules: { unspaced: true }, tags: [''], lemmas: [['我们', '', 5, [], 'c']], roman: { 我们: 'wǒmen', 去: 'qù' } }
  const { gzipSync } = await import('node:zlib')
  const lexicon = browserLexicon({ version: 'test', cacheStorage: null, fetchImpl: async url => { asked.push(url); return new Response(gzipSync(JSON.stringify(net))) } })
  assert.deepEqual((await lexicon.romanizer('Korean')).words(['서울', '감사합니다']), { 서울: 'seoul', 감사합니다: 'gamsahamnida' })
  assert.deepEqual(asked, [], 'Korean: rules alone, nothing downloaded')
  assert.deepEqual((await lexicon.romanizer('Chinese')).words(['我们去']), { 我们去: 'wǒmen qù' })
  assert.equal(asked.length, 1)
  assert.equal(await lexicon.romanizer('German'), null)
})

test('a line written without spaces: the words the word list found in it, before the browser\'s split', async () => {
  const { rememberSplits, splitOf, textParts } = await import('../extension/lib/words.js')
  const line = '今日は東京に行きたいです！'
  rememberSplits([[line, [{ text: '今日', word: true }, { text: 'は', word: true }, { text: '東京', word: true }, { text: 'に', word: true }, { text: '行きたい', word: true }, { text: 'です', word: true }, { text: '！', word: false }]], ['Das Haus', [{ text: 'Das', word: true }]]])
  assert.deepEqual(textParts(line, 'ja').filter(part => part.word).map(part => part.text), ['今日', 'は', '東京', 'に', '行きたい', 'です'])
  assert.equal(splitOf('Das Haus'), null, 'a language with spaces: as before')
  assert.ok(textParts('明日も行きたい', 'ja').length > 1, 'a line not split by the word list: the browser\'s split')
})

test('a zero-width non-joiner inside a word keeps it one word (Persian می‌خواهم)', async () => {
  const { textParts } = await import('../extension/lib/words.js')
  assert.deepEqual(textParts('نمی\u200cدونم چی', 'fa').filter(part => part.word).map(part => part.text), ['نمی\u200cدونم', 'چی'])
})
