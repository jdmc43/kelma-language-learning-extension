import assert from 'node:assert/strict'
import test from 'node:test'
import { languageCode, languageName } from '../extension/lib/languages.js'

test('language names, codes and dialects resolve to one subtitle code', () => {
  assert.equal(languageCode('German'), 'de')
  assert.equal(languageCode('de-AT'), 'de')
  assert.equal(languageCode('Darija (Moroccan Arabic)'), 'ar')
  assert.equal(languageCode('iw'), 'he')
  assert.equal(languageCode('Classical Greek'), 'el')
  assert.equal(languageCode('Klingon'), '')
  assert.equal(languageCode(''), '')
})

test('codes read back as the names Kelma uses', () => {
  assert.equal(languageName('de'), 'German')
  assert.equal(languageName('el'), 'Greek')
  assert.equal(languageName('pt-BR'), 'Portuguese')
  assert.equal(languageName('ca'), 'Catalan')
  assert.equal(languageName(''), '')
})

test('languages written without spaces are split into words; others keep the subtitle rule', async () => {
  const { textParts, unspacedLanguage } = await import('../extension/lib/words.js')
  const words = (text, code) => textParts(text, code).filter(part => part.word).map(part => part.text)
  assert.deepEqual(words('今日はいい天気ですね。', 'ja'), ['今日', 'は', 'いい', '天気', 'です', 'ね'])
  assert.deepEqual(words('我们去北京吧', 'zh-CN'), ['我们', '去', '北京', '吧'])
  assert.deepEqual(words('Das ist l’été', 'de'), ['Das', 'ist', 'l’été'])
  assert.equal(textParts('今日は', 'ja').map(part => part.text).join(''), '今日は', 'nothing is lost')
  assert.equal(unspacedLanguage('German'), '')
})
