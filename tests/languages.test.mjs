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
