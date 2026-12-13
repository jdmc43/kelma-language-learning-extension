// The Card Maker's rules, checked against kelma.tech's (PostCard, CardComponent,
// cardReview.js, cardWords.js, dialect.js, imagePrompt.js, imageAttribution.js,
// cardWordAudio.js, pronunciationSource.js, aiLimit.js, kelmaStorage.js).
import assert from 'node:assert/strict'
import test from 'node:test'
import { aiLimit, createKelmaApi, kelmaStorageFull } from '../extension/lib/kelma-api.js'
import { imageAttribution } from '../extension/study/card-dom.js'
import { defaultImagePrompt, normalizeImagePrompt } from '../extension/study/card-image-browser.js'
import { dialectWordDiffers, formattedDate, reviewedCardWords, reviewedCardWordsChanged } from '../extension/study/card-maker-view.js'
import { existingKnownWordLink } from '../extension/study/kelma-cards.js'
import { pronunciationSourceIndicator } from '../extension/study/pronunciation-button.js'
import { cardWordAudio, cardWordPronunciation } from '../extension/study/word-audio-dialog.js'

test('a word already linked to a card: the word, its root, or another form of the root', () => {
  const known = {
    haus: { cardId: '1700000000001', learnStatus: 'learning', meaning: 'house' },
    häuser: { formOf: 'haus', cardId: 'manual' },
    gehen: { cardId: 'manual' },
    ging: { formOf: 'gehen', cardId: '1700000000002' }
  }
  assert.deepEqual(existingKnownWordLink('Haus!', known), { key: 'haus', rootKey: 'haus', cardId: '1700000000001', status: 'learning', meaning: 'house' })
  assert.equal(existingKnownWordLink('Häuser', known).cardId, '1700000000001')
  assert.equal(existingKnownWordLink('gehen', known).cardId, '1700000000002')
  assert.equal(existingKnownWordLink('Meer', known), null)
  assert.equal(existingKnownWordLink('', known), null)
  // "manual" and "upload" aren't cards
  assert.equal(existingKnownWordLink('x', { x: { cardId: 'upload' } }), null)
})

test('the words as reviewed: spaces folded, edits seen against the words Kelma wrote', () => {
  const card = { non_english_word: ' das  Haus ', english_word: 'house', original_non_english_word: 'das Haus', original_english_word: 'house' }
  assert.deepEqual(reviewedCardWords(card), { learningWord: 'das Haus', baseWord: 'house' })
  assert.equal(reviewedCardWordsChanged(card), false)
  assert.equal(reviewedCardWordsChanged({ ...card, english_word: 'home' }), true)
  assert.equal(reviewedCardWordsChanged({ non_english_word: 'a', english_word: 'b' }), false)
})

test('a dialect form is flagged only when it is another word, not another spelling', () => {
  assert.equal(dialectWordDiffers('أكل', 'اكل'), false) // hamza seat
  assert.equal(dialectWordDiffers('مدرسة', 'مدرسه'), false) // ta marbuta
  assert.equal(dialectWordDiffers('كْتَب', 'كتب'), false) // vowel marks
  assert.equal(dialectWordDiffers('بزاف', 'كثير'), true)
  assert.equal(dialectWordDiffers('', 'كثير'), false)
})

test('the image prompt: the card\'s words, at most 240 characters', () => {
  assert.equal(defaultImagePrompt({ english_word: '  a   red  house ' }), 'a red house')
  assert.equal(defaultImagePrompt({ image_prompt: 'old prompt', english_word: 'house' }), 'old prompt')
  assert.equal(defaultImagePrompt({ non_english_word: 'Haus' }), 'Haus')
  assert.equal(normalizeImagePrompt('x'.repeat(300)).length, 240)
})

test('an image credit keeps only safe https links', () => {
  assert.deepEqual(imageAttribution({ text: 'Photo by A', sourceUrl: 'https://example.com/a', license: 'CC BY 4.0', licenseUrl: 'javascript:alert(1)' }),
    { text: 'Photo by A', sourceUrl: 'https://example.com/a', license: 'CC BY 4.0' })
  assert.equal(imageAttribution({ sourceUrl: 'https://example.com' }), null)
  assert.equal(imageAttribution({ text: 'x', sourceUrl: 'https://user:pw@example.com' }).sourceUrl, undefined)
})

test('the word audio: from the video or an AI voice, and what it is spoken from', () => {
  assert.deepEqual(cardWordAudio({ scene_word_audio: true, audio: { backWordUrl: 'b', backWordVideoUrl: 'v' } }), { use: 'video', hasClip: true, clipUrl: 'b', label: 'From the video' })
  assert.deepEqual(cardWordAudio({ scene_word_clip: true, audio: { backWordUrl: 'b', backWordVideoUrl: 'v' } }), { use: 'ai', hasClip: true, clipUrl: 'v', label: 'AI voice' })
  assert.equal(cardWordAudio({ audio: { backWordUrl: 'b' } }).label, 'Change voice')
  assert.deepEqual(cardWordPronunciation({
    non_english_word: ' بزاف ', from_language: 'Arabic', dialect_primary: true, dialect: 'Moroccan', pronunciation_guide: 'bzaf',
    non_english_sentences: ['كاين بزاف'], deck_name: 'Darija'
  }), { text: 'بزاف', language: 'Arabic', dialect: 'Moroccan', context: 'كاين بزاف', pronunciationGuide: 'bzaf', deck: 'Darija' })
  assert.equal(cardWordPronunciation({ non_english_word: 'x', dialect: 'Moroccan', pronunciation_guide: 'g' }).dialect, '')
})

test('where a pronunciation came from', () => {
  assert.deepEqual(pronunciationSourceIndicator({ type: 'wikimedia', artist: 'Ana', license: 'CC BY-SA 4.0' }, 'HIT'),
    { label: 'Human', title: 'Human recording by Ana · CC BY-SA 4.0 · served from cache' })
  assert.equal(pronunciationSourceIndicator({ type: 'local', model: 'Qwen3-TTS 1.7B' }).label, 'Qwen')
  assert.equal(pronunciationSourceIndicator({ type: 'openai-tts', model: 'gpt-4o-mini-tts', voice: 'alloy' }).title, 'AI-generated by gpt-4o-mini-tts · alloy voice')
  assert.equal(pronunciationSourceIndicator(null), null)
})

test('an AI limit says what to do; a full storage, how full and where the plans are', async () => {
  assert.deepEqual(aiLimit(402, { code: 'AI_CREDIT_FREE_DAILY', error: 'You made today’s 10 free cards.' }), { code: 'AI_CREDIT_FREE_DAILY', message: 'You made today’s 10 free cards.' })
  assert.equal(aiLimit(402, { code: 'OTHER' }), null)
  assert.equal(aiLimit(500, { code: 'AI_CREDIT_X' }), null)
  assert.deepEqual(kelmaStorageFull({ code: 'KELMA_STORAGE_FULL', usedBytes: 2 * 1024 ** 3, quotaBytes: 2 * 1024 ** 3, plansUrl: 'https://kelma.tech/plans' }),
    { text: 'KelmaSync storage is full (2.0 GB of 2.0 GB used). Studying keeps syncing; delete media to add more.', plansUrl: 'https://kelma.tech/plans' })
  assert.equal(kelmaStorageFull({ code: 'KELMA_STORAGE_FULL', plansUrl: 'http://x' }).plansUrl, '')
  assert.equal(kelmaStorageFull(null), null)

  // The card's error carries Kelma's sentence (and the limit), not a generic one.
  const fetcher = async () => new Response(JSON.stringify({ code: 'AI_CREDIT_FREE_DAILY', error: 'You made today’s 10 free cards.' }), { status: 402 })
  const api = createKelmaApi('t', fetcher)
  await assert.rejects(api.postCard({ text: 'Haus' }), err => err.limit?.code === 'AI_CREDIT_FREE_DAILY' && err.message === 'You made today’s 10 free cards.')
})

test('the Card Maker\'s Kelma requests', async () => {
  const calls = []
  const fetcher = async (url, init) => {
    calls.push({ url: String(url), method: init.method, body: init.body ? JSON.parse(init.body) : null })
    if (String(url).includes('get_sync_status')) return new Response(JSON.stringify({ uriExists: true }), { status: 200 })
    if (String(url).includes('pronunciation-guide')) return new Response(JSON.stringify({ guide: ' bzaf ' }), { status: 200 })
    if (String(url).includes('pronunciation-audio')) return new Response(new Blob(['x']), { status: 200, headers: { 'x-kelma-tts-source': 'local' } })
    return new Response(JSON.stringify({ ok: true }), { status: 200 })
  }
  const api = createKelmaApi('t', fetcher)
  assert.equal(await api.syncAvailable(), true)
  assert.equal(await api.pronunciationGuide({ text: 'بزاف', from: 'Arabic', dialect: 'Moroccan', deck: 'D' }), 'bzaf')
  const audio = await api.pronunciationAudio({ text: 'x', from: 'Arabic' })
  assert.equal(audio.headers.get('x-kelma-tts-source'), 'local')
  await api.imageGenerationOptions(' Deutsch ')
  await api.imageCacheSearch({ cardId: 'c1', query: 'house' })
  await api.swapCardImage({ cardId: 'c1', mode: 'library' })
  await api.cardWordAudio({ cardId: 'c1', use: 'video' })
  assert.deepEqual(calls.map(call => `${call.method} ${call.url.replace('https://kelma.tech/async/user', '')}`), [
    'GET /get_sync_status', 'POST /pronunciation-guide', 'POST /pronunciation-audio', 'GET /image-generation-options?deck=Deutsch',
    'POST /image-cache-search', 'POST /swap_card_image', 'POST /card_word_audio'
  ])
  assert.deepEqual(calls[4].body, { cardId: 'c1', query: 'house', limit: 80 })
})

test('a card\'s date is shown in the learner\'s time (Kelma dates cards in UTC)', () => {
  const at = new Date(2026, 11, 13, 0, 12, 33) // 00:12:33 local
  assert.equal(formattedDate(at.toISOString()), '12/13/26, 00:12:33')
  assert.equal(formattedDate(''), '')
})
