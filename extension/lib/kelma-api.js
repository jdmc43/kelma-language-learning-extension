// Kelma's account API (kelma.tech), for learners signed in with a Kelma account.
// Third-party KelmaSync servers never reach it.
const ORIGIN = 'https://kelma.tech/async/user'

export { languageCode } from './languages.js'

export async function kelmaRequest(path, { token, body, signal, raw = false, timeoutMs = 60_000 }, fetcher = fetch) {
  const timeout = AbortSignal.timeout(body instanceof FormData ? 180_000 : timeoutMs)
  const response = await fetcher(`${ORIGIN}${path}`, {
    method: body ? 'POST' : 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store',
    headers: { authorization: `Bearer ${token}`, ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {}) },
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    body
  })
  if (raw && response.ok) return response
  const data = await response.json().catch(() => null)
  const fail = message => Object.assign(new Error(message), { status: response.status, code: String(data?.code || ''), data })
  if (response.status === 401) throw fail('Kelma sign-in expired. Sign out and sign back in.')
  const message = typeof data?.error === 'string' ? data.error : typeof data?.message === 'string' ? data.message : ''
  const clean = message ? message.replaceAll(token, '[redacted]').slice(0, 300) : ''
  // An AI limit (the free plan's cards today, a plan's credit) says what to do, in Kelma's words.
  const limit = aiLimit(response.status, data)
  if (limit) throw Object.assign(fail(limit.message), { limit })
  if (response.status === 402 || response.status === 403) throw fail(clean || 'This Kelma feature requires eligible paid or granted access.')
  if (!response.ok) throw fail(clean || `Kelma request failed (${response.status}).`)
  return data
}

/** Kelma's AI limits come back as 402/503 with an AI_CREDIT_* code and a sentence for the learner (kelma.tech's aiLimitFromError). */
export function aiLimit(status, data) {
  const code = String(data?.code || '')
  if (!(status === 402 || status === 503) || !/^AI_CREDIT_/.test(code)) return null
  const message = String(data?.error || data?.message || '').trim()
  return { code, message: message || 'Kelma AI is unavailable for this account right now.' }
}

/**
 * A full KelmaSync storage (a card saved, but not synced): its sentence, and the
 * plans page (kelma.tech's kelmaStorageFull).
 */
export function kelmaStorageFull(value) {
  if (value?.code !== 'KELMA_STORAGE_FULL') return null
  const gb = bytes => { const n = (Number(bytes) || 0) / (1024 * 1024 * 1024); return `${n >= 10 ? n.toFixed(0) : n.toFixed(1)} GB` }
  const used = Number(value.usedBytes) || 0
  const quota = Number(value.quotaBytes) || 0
  const usage = quota > 0 ? ` (${gb(used)} of ${gb(quota)} used)` : ''
  return {
    text: `KelmaSync storage is full${usage}. Studying keeps syncing; delete media to add more.`,
    plansUrl: /^https:\/\//.test(String(value.plansUrl || '')) ? value.plansUrl : ''
  }
}

const localDay = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

// The requests that save the learner's words (kelma.tech's isKnownWordsChange).
const WORDS_SAVED = /^\/(?:insert_known_word|update_known_word|link_word_to_card|sync_recognition|words\/ops)(?:[/?#]|$)/

/** Kelma's API on a session token. onWordsSaved(): a request saved the learner's words. */
export function createKelmaApi(token, fetcher = fetch, { onWordsSaved = () => {} } = {}) {
  const get = (path, params) => kelmaRequest(params ? `${path}?${new URLSearchParams(params)}` : path, { token }, fetcher)
  const post = async (path, body, options = {}) => {
    const data = await kelmaRequest(path, { token, body: JSON.stringify(body), ...options }, fetcher)
    if (WORDS_SAVED.test(path)) onWordsSaved()
    return data
  }

  return {
    // The words the API works out (/user/words/*: states, resolve, changes, ops), for
    // @kelma/words' client: request(method, path, body).
    words: (method, path, body) => {
      const relative = String(path).replace(/^\/user(?=\/)/, '')
      return method === 'GET' ? kelmaRequest(relative, { token }, fetcher) : post(relative, body)
    },
    videoSettings: () => get('/get-video-settings'),
    // The endpoint replaces every setting: pass the whole object read above.
    saveVideoSettings: settings => post('/insert-video-settings', settings),
    decks: async () => {
      const data = await get('/get_decks')
      return Array.isArray(data?.decks) ? data.decks.filter(name => typeof name === 'string') : []
    },

    knownWords: async language => (await get('/get_known_words', { language, day: localDay() }))?.knownWords || {},
    setWordState: (word, status, { from, to, videoSettings }) =>
      post('/insert_known_word', { text: word, word, status, fromLanguage: from, toLanguage: to, cardId: 'manual', videoSettings }),
    saveMeaning: (word, meaning, { from, status }) =>
      post('/update_known_word', { word, meaning, fromLanguage: from, status: status ?? null, cardId: 'manual' }),
    translations: async (text, { from, to, dialect = '', deck = '' }) => {
      const data = await post('/auto-translate', { text, from, to, ...(dialect ? { dialect } : {}), ...(deck ? { deck } : {}) })
      return Array.isArray(data?.translations) ? data.translations.filter(item => typeof item === 'string' && item.trim()) : []
    },
    // Romanization, from Kelma's shared cache first: a line's words, or a whole
    // track's (kept with the video so it opens romanized next time).
    romanizeWords: async (words, from, sourceKey = '') => (await post('/transliterate-line', { words, from, sourceKey }))?.map || {},
    romanizeAll: async (words, from, sourceKey = '') =>
      (await post('/transliterate-content', { words, from, sourceKey }, { timeoutMs: 180_000 }))?.map || {},
    pronunciation: async ({ text, from, deck, context }, signal) => {
      const response = await post('/pronunciation-audio', { text, from, deck, context }, { raw: true, signal })
      return response.blob()
    },
    // kelma.tech's pronunciation button: the audio with where it came from (its
    // headers), the sources it can be made again from, and making it again.
    pronunciationAudio: async (body, signal) => {
      const response = await post('/pronunciation-audio', body, { raw: true, signal })
      return { blob: await response.blob(), headers: response.headers }
    },
    pronunciationSources: body => post('/pronunciation-sources', body),
    regeneratePronunciation: async body => {
      const response = await post('/regenerate-pronunciation-audio', body, { raw: true, timeoutMs: 180_000 })
      return { blob: await response.blob(), headers: response.headers }
    },
    // A dialect's phonetic guide for a word (the card's audio is spoken from it).
    pronunciationGuide: async ({ text, from, dialect, context = '', deck = '' }) =>
      String((await post('/pronunciation-guide', { text, from, dialect, context, deck }))?.guide || '').trim(),

    subtitles: async (sourceKey, language) => {
      const data = await get('/get-video-subtitles', { sourceKey, ...(language ? { language } : {}) })
      return { srt: String(data?.srtText || ''), track: data?.track || null }
    },
    saveSubtitles: (sourceKey, srtText, { language = '', source = 'saved' } = {}) =>
      post('/set-video-subtitles', { sourceKey, srtText, source, ...(language ? { language } : {}) }),
    youtubeSubtitles: async (videoId, lang) => {
      const response = await fetcher(`${ORIGIN}/youtube-subs?${new URLSearchParams({ video: videoId, lang })}`, {
        redirect: 'error', credentials: 'omit', cache: 'no-store', headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(90_000)
      })
      const data = await response.json().catch(() => null)
      if (response.status === 401) throw new Error('Kelma sign-in expired. Sign out and sign back in.')
      return data?.ok && typeof data.srt === 'string' ? { srt: data.srt, machine: data.machine === true } : null
    },
    youtubeLanguages: async videoId => {
      const data = await get('/youtube-caption-languages', { video: videoId }).catch(() => null)
      return { spoken: String(data?.spokenLanguage || ''), languages: Array.isArray(data?.languages) ? data.languages : [] }
    },
    // The library, with each video's dialect and dialect mode for the deck.
    library: deck => get('/get-video-library', deck ? { deck } : undefined),
    // Inspector extras: a grammar explanation, and a word's dialect (or standard) form.
    grammarTip: async ({ text, from, to, dialect = '' }) =>
      String((await post('/grammar-tip', { text, word: text, from, to, dialect }, { timeoutMs: 45_000 }))?.grammar || '').trim(),
    dialectWord: async ({ text, from, dialect, deck, toStandard = false }) =>
      String((await post('/dialect-word', { text, word: text, from, dialect, deck, mode: toStandard ? 'to_standard' : 'to_dialect' }))?.dialectWord || '').trim(),
    setVideoDialect: ({ sourceKey, deck, language, dialect, dialectMode }) =>
      post('/set-video-dialect-mode', { sourceKey, deckName: deck, language, dialect, dialectMode }),

    // New-lemma dots: each word's lemma and whether it is the learner's (only
    // while they show the dots), and whether streaks are on at all.
    // Reading aids (Kelma's dictionaries, no AI): furigana over kanji, a colour
    // per Mandarin tone; per word, up to 80 at a time.
    readingAids: async (language, texts) => (await post('/reading-aids', { language, texts }))?.map || {},
    // The translation line: up to 12 subtitle lines at a time (Kelma caches them).
    translateLines: async (lines, { from, to, deck, dialect = '' }) =>
      (await post('/translate-lines', { lines, from, to, deckName: deck, ...(dialect ? { dialect } : {}) }))?.translations || [],
    // How much of a video the learner understands, kept per video (first, latest, best).
    videoComprehension: async sourceKey => (await get('/progress/video', { sourceKey }))?.record || null,
    recordComprehension: (sourceKey, pct, language) =>
      post('/progress/video', { sourceKey, pct, language, utcOffsetMinutes: -new Date().getTimezoneOffset() }),
    // The study timer: today's time per deck (each logged minute earns XP), and
    // the learner's progress (streak, today's XP and goal).
    studyTimes: async deckName => (await get('/get_study_times', { deckName }))?.studyTimes || [],
    logStudyTime: (deckName, seconds) => post('/log_study_time', {
      deckName,
      time: { h: Math.floor(seconds / 3600), m: Math.floor((seconds % 3600) / 60), s: seconds % 60 },
      utcOffsetMinutes: -new Date().getTimezoneOffset()
    }),
    progress: () => get('/progress', { utcOffsetMinutes: String(-new Date().getTimezoneOffset()) }),
    lemmas: async (language, words, fresh = false) => (await post('/progress/lemmas', { language, words, fresh }))?.lemmas || {},
    streaksOn: async () => (await get('/progress', { utcOffsetMinutes: String(-new Date().getTimezoneOffset()) }))?.enabled !== false,
    createDeck: deckName => post('/create_sync_deck', { deckName }),

    // The Card Maker's queues: cards being made, ready to add, and added.
    processingCards: async () => (await get('/get_processing_cards'))?.cards || [],
    readyCards: async () => (await get('/get_ready_cards'))?.cards || [],
    insertedCards: async () => (await get('/get_inserted_cards'))?.cards || [],
    // Writing the card, its audio and finding its picture take a while.
    postCard: (card, signal) => post('/post_card', card, { signal, timeoutMs: 180_000 }),
    updateCardWords: (cardId, learningWord, baseWord) => post('/update_ready_card_words', { cardId, learningWord, baseWord }),
    // Whether KelmaSync is set up (else Accept saves the card to the deck, for later).
    syncAvailable: async () => {
      const data = await get('/get_sync_status')
      return Boolean(data?.syncAvailable ?? data?.uriExists)
    },
    // Another picture for a card: Kelma's image cache, a free stock one, or a generator.
    imageGenerationOptions: deck => get('/image-generation-options', { deck: String(deck || '').trim() }),
    imageCacheSearch: ({ cardId, query, limit = 80 }) => post('/image-cache-search', { cardId, query, limit }),
    swapCardImage: payload => post('/swap_card_image', payload, { timeoutMs: 180_000 }),
    // The card's word audio: the word as spoken in the video, or an AI voice.
    cardWordAudio: payload => post('/card_word_audio', payload, { timeoutMs: 120_000 }),
    uploadCard: (cardId, deckName) => post('/upload_card', { cardId, deckName, forceUpload: false }),
    deleteCard: id => post('/delete_card', { id }),
    linkCardWord: (word, cardId, { from, to, deck, videoSettings }) =>
      post('/insert_known_word', { word, status: 'new', cardId, linkedDeck: deck, fromLanguage: from, toLanguage: to, videoSettings }),
    // The linker (kelma.tech's): the learner's cards as KelmaSync mirrors them, by deck,
    // a mirror sync and its progress, and a word linked to one of the cards.
    deckLinkCards: ({ decks, language }) => post('/deck_link_cards', { decks, deck: decks[0], language }),
    syncDeckLinkCards: deck => post('/deck_link_cards/sync', { deck }),
    deckLinkSync: jobId => get(`/deck_link_cards/sync/${encodeURIComponent(jobId)}`),
    linkWordToCard: payload => post('/link_word_to_card', payload)
  }
}
