import assert from 'node:assert/strict'
import test from 'node:test'
import { createKelmaApi, languageCode } from '../extension/lib/kelma-api.js'
import { pageSource, pickPageTrack } from '../extension/lib/page-subtitles.js'
import { scenePayload } from '../extension/lib/scene-payload.js'
import { deckLanguages, loadKelmaStudy, saveKelmaStudy } from '../extension/lib/study-settings.js'
import { suggestTranslations } from '../extension/lib/study-ai.js'
import { dialectWord } from '../extension/lib/card-writer.js'
import { clock, normalizeCues } from '../extension/lib/subtitles.js'
import { kelmaWords } from '../extension/lib/word-store.js'
import { cleanSelection, createWordList, entryState, textParts, wordKey } from '../extension/lib/words.js'

const token = 'test-token'

function kelmaFake(handler) {
  const calls = []
  const fetcher = async (url, init) => {
    assert.ok(url.startsWith('https://kelma.tech/async/user/'))
    assert.equal(init.headers.authorization, `Bearer ${token}`)
    assert.equal(init.redirect, 'error')
    assert.equal(init.credentials, 'omit')
    const call = { path: url.slice('https://kelma.tech/async/user'.length), body: init.body ? JSON.parse(init.body) : null }
    calls.push(call)
    return Response.json(await handler(call))
  }
  return { calls, api: createKelmaApi(token, fetcher) }
}

test('words: subtitle words, keys and the learner’s states (forms, linked cards, Arabic spellings)', () => {
  assert.deepEqual(textParts('Na, l’été?').map(part => [part.text, part.word]), [['Na', true], [', ', false], ['l’été', true], ['?', false]])
  assert.equal(cleanSelection(' «Das Haus», '), 'Das Haus')
  assert.equal(wordKey('المُفَضَّل'), 'المفضل')
  assert.equal(entryState({ learnStatus: 'new', cardId: '123', ankiState: 'young' }), 'young', 'a linked card’s review state wins')
  assert.equal(entryState({ learnStatus: 'learning', cardId: '123', ankiState: 'young', lastUpdated: '2026-12-02', ankiSyncedAt: '2026-12-01' }), 'learning')
  assert.equal(entryState({ learnStatus: 'known' }), 'mature')
  const list = createWordList({
    Haus: { learnStatus: 'mature', meaning: 'house' },
    'Häuser': { formOf: 'Haus' },
    'المُفَضَّل': { learnStatus: 'young' }
  }, 'Arabic')
  assert.equal(list.stateOf('häuser'), 'mature', 'a form without its own state takes its headword’s')
  assert.equal(list.headOf('Häuser'), 'haus')
  assert.equal(list.stateOf('والمفضله'), 'young', 'Arabic clitics and spellings')
  assert.equal(list.stateOf('Garten'), null)
  list.set('Garten', { learnStatus: 'new' })
  assert.equal(list.stateOf('garten'), 'new')
  list.set('Garten', null)
  assert.equal(list.stateOf('garten'), null)
})

test('Kelma word store: optimistic states, the forms Kelma adds, and meanings on the headword', async () => {
  const { api, calls } = kelmaFake(({ path }) => {
    if (path.startsWith('/get_known_words')) return { knownWords: { haus: { learnStatus: 'learning', meaning: 'house' }, 'häuser': { formOf: 'haus' } } }
    if (path === '/insert_known_word') return { addedWords: [{ form: 'Hauses', translation: 'of the house' }] }
    return { ok: true }
  })
  const store = kelmaWords(api, { from: 'German', to: 'English', videoSettings: { autoForm: true } })
  await store.load()
  assert.match(calls[0].path, /^\/get_known_words\?language=German&day=\d{4}-\d{2}-\d{2}$/)
  const pending = store.setState('Haus', 'mature')
  assert.equal(store.list.stateOf('Haus'), 'mature', 'shown before Kelma answers')
  await pending
  assert.deepEqual(calls[1].body, { text: 'haus', word: 'haus', status: 'mature', fromLanguage: 'German', toLanguage: 'English', cardId: 'manual', videoSettings: { autoForm: true } })
  assert.equal(store.list.stateOf('Hauses'), 'mature')
  await store.setMeaning('Häuser', 'house, home')
  assert.deepEqual(calls[2], { path: '/update_known_word', body: { word: 'haus', meaning: 'house, home', fromLanguage: 'German', status: 'mature', cardId: 'manual' } })
  await store.setState('das Haus', null)
  assert.equal(store.list.stateOf('Haus'), null, 'clearing a phrase clears its words')
})

test('Kelma API: card making, review and subtitles go to their endpoints', async () => {
  const { api, calls } = kelmaFake(({ path }) => {
    if (path === '/post_card') return { data: { id: 'c1' } }
    if (path.startsWith('/get-video-subtitles')) return { srtText: '1\n00:00:01,000 --> 00:00:02,000\nHi', track: { source: 'youtube' } }
    return { ok: true }
  })
  assert.equal((await api.postCard({ text: 'Haus', deckName: 'German' })).data.id, 'c1')
  await api.updateCardWords('c1', 'Haus', 'house')
  await api.uploadCard('c1', 'German')
  await api.deleteCard('c2')
  const saved = await api.subtitles('youtube:abcdefghijk', 'de')
  assert.equal(saved.track.source, 'youtube')
  assert.deepEqual(calls.map(call => call.path), ['/post_card', '/update_ready_card_words', '/upload_card', '/delete_card', '/get-video-subtitles?sourceKey=youtube%3Aabcdefghijk&language=de'])
  assert.deepEqual(calls[2].body, { cardId: 'c1', deckName: 'German', forceUpload: false })
  assert.equal(languageCode('Classical Greek'), 'el')
  assert.equal(languageCode('German'), 'de')
})

test('study settings: per-deck languages are read either way and written back whole', async () => {
  assert.deepEqual(Object.keys(deckLanguages([{ deck: 'A', fromLanguage: 'German', toLanguage: 'English' }, { deck: 'B' }])), ['A'])
  const settings = { preferredDeck: 'Arabic', autoCardLink: true, deckLanguageOptions: [{ deck: 'Arabic', fromLanguage: 'Arabic', toLanguage: 'English', updatedAt: '2026-01-01T00:00:00Z' }] }
  let saved
  const api = { videoSettings: async () => settings, decks: async () => ['German', 'Arabic'], saveVideoSettings: async next => { saved = next } }
  const study = await loadKelmaStudy(api)
  assert.deepEqual([study.deck, study.from, study.to], ['Arabic', 'Arabic', 'English'])
  await saveKelmaStudy(api, { ...study, deck: 'German', from: 'German', to: 'English' })
  assert.equal(saved.preferredDeck, 'German')
  assert.equal(saved.autoCardLink, true, 'the other settings go back unchanged')
  assert.deepEqual(saved.deckLanguageOptions.map(row => [row.deck, row.fromLanguage]).sort(), [['Arabic', 'Arabic'], ['German', 'German']])
})

test('page sources, page tracks, cues and the card scene', () => {
  assert.deepEqual(pageSource('https://youtu.be/dQw4w9WgXcQ?t=3'), {
    sourceKey: 'youtube:dQw4w9WgXcQ', value: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', youtubeId: 'dQw4w9WgXcQ', page: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
  })
  assert.equal(pageSource('https://example.org/watch#t=5').sourceKey, 'file:https://example.org/watch')
  assert.equal(pageSource('chrome://settings'), null)
  assert.equal(pickPageTrack([{ lang: 'en' }, { lang: 'de-DE', label: 'Deutsch' }], 'de').label, 'Deutsch')
  assert.deepEqual(normalizeCues([{ start: 2, end: 3, text: '<i>B</i>' }, { start: 1, end: 2, text: 'A' }, { start: 4, end: 3, text: 'bad' }]),
    [{ start: 1, end: 2, text: 'A' }, { start: 2, end: 3, text: 'B' }])
  assert.equal(clock(3725), '1:02:05')
  const played = scenePayload({ image: 'data:image/jpeg;base64,AAAA', audio: 'UklG', audioMime: 'audio/wav', heardBefore: 0.4 }, { line: 'Das Haus', word: 'Haus' })
  assert.deepEqual([played.audioMime, played.heardBefore, played.word], ['audio/wav', 0.4, 'Haus'])
  assert.equal(scenePayload({ missing: 'not played' }, { line: 'x' }), null, 'nothing to send without a picture or recording')
})

test('OpenRouter meaning suggestions: short lines from the chosen model, nothing without a key', async () => {
  assert.deepEqual(await suggestTranslations({ token: '', model: 'm', text: 'Haus', from: 'German', to: 'English' }), [])
  let sent
  const fetcher = async (url, init) => {
    sent = { url, body: JSON.parse(init.body) }
    return Response.json({ choices: [{ message: { content: '1. house\n- home\n• house\nbuilding\nextra' } }] })
  }
  const list = await suggestTranslations({ token: 'k', model: 'example/model', text: 'Haus', context: 'Das Haus ist groß.', from: 'German', to: 'English' }, fetcher)
  assert.deepEqual(list, ['house', 'home', 'building'])
  assert.equal(sent.url, 'https://openrouter.ai/api/v1/chat/completions')
  assert.equal(sent.body.model, 'example/model')
})

test('the learner’s phrases are found in a line, longest first', async () => {
  const { phraseRuns, createWordList } = await import('../extension/lib/words.js')
  const list = createWordList({ 'nach hause': { learnStatus: 'learning' }, 'nach hause gehen': { learnStatus: 'young' }, haus: { learnStatus: 'new' } }, 'German')
  const { states, longest } = list.phrases()
  assert.equal(longest, 3)
  const lookup = joined => states.get(joined) || null
  assert.deepEqual(phraseRuns(['wir', 'gehen', 'nach', 'hause', 'gehen'], lookup, { maxLength: longest }), [[2, 4, 'young']])
  assert.deepEqual(phraseRuns(['nach', 'hause', 'und', 'nach', 'hause'], lookup, { maxLength: longest }), [[0, 1, 'learning'], [3, 4, 'learning']])
  // Without spaces: a compound saved whole is several of the browser's words.
  const japanese = createWordList({ 天気予報: { learnStatus: 'mature' } }, 'Japanese')
  assert.deepEqual(phraseRuns(['明日', 'の', '天気', '予報'], joined => (japanese.entry(joined) ? japanese.stateOf(joined) : null), { joinWith: '' }), [[2, 3, 'mature']])
})

test('a file in Kelma’s player is kept by its name and size, on this computer only', async () => {
  const { playerSource } = await import('../extension/lib/page-subtitles.js')
  const base = 'chrome-extension://abc/player.html'
  assert.deepEqual(playerSource(`${base}#name=Folge+1.mkv&size=1234`), {
    sourceKey: 'local:Folge 1.mkv:1234', value: 'Folge 1.mkv', youtubeId: '', page: '', local: true, name: 'Folge 1.mkv'
  })
  assert.equal(playerSource(base).empty, true)
})

test('a deck’s dialect goes to kelma.tech with its languages (fromDialect), newest when changed', async () => {
  let saved = null
  const api = { saveVideoSettings: async settings => { saved = settings } }
  const old = '2026-01-01T00:00:00.000Z'
  const study = {
    deck: 'Deutsch', from: 'German', to: 'English',
    languages: { Darija: { from: 'Arabic', to: 'English', fromDialect: 'Moroccan' }, Deutsch: { from: 'German', to: 'English' } },
    videoSettings: { preferredDeck: 'Deutsch', deckLanguageOptions: [
      { deck: 'Darija', fromLanguage: 'Arabic', toLanguage: 'English', fromDialect: '', updatedAt: old },
      { deck: 'Deutsch', fromLanguage: 'German', toLanguage: 'English', updatedAt: old }
    ] }
  }
  await saveKelmaStudy(api, study)
  const darija = saved.deckLanguageOptions.find(row => row.deck === 'Darija')
  assert.equal(darija.fromDialect, 'Moroccan')
  assert.notEqual(darija.updatedAt, old)
})

test('the word’s dialect form and standard form on the key, with Kelma’s prompts', async () => {
  const bodies = []
  const fetcher = async (_, init) => { bodies.push(JSON.parse(init.body)); return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(bodies.length === 1 ? { dialectWord: 'بزاف' } : { standardWord: 'كثير' }) } }] }), { status: 200 }) }
  assert.equal(await dialectWord({ token: 't', model: 'm', text: 'كثير', from: 'Arabic', dialect: 'Moroccan' }, fetcher), 'بزاف')
  assert.match(bodies[0].messages[0].content, /native speaker of the Moroccan dialect of Arabic.*For reference, Moroccan uses words like: الآن→دابا/s)
  assert.equal(await dialectWord({ token: 't', model: 'm', text: 'بزاف', from: 'Arabic', dialect: 'Moroccan', toStandard: true }, fetcher), 'كثير')
  assert.match(bodies[1].messages[0].content, /is from the Moroccan dialect of Arabic\. Give the STANDARD/)
  assert.equal(await dialectWord({ token: '', model: 'm', text: 'x', from: 'Arabic', dialect: 'Moroccan' }, fetcher), '')
})
