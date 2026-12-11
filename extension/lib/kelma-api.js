// Kelma's account API (kelma.tech), for learners signed in with a Kelma account.
// Third-party KelmaSync servers never reach it.
const ORIGIN = 'https://kelma.tech/async/user'

const LANGUAGE_CODES = {
  english: 'en', spanish: 'es', chinese: 'zh', hindi: 'hi', arabic: 'ar', french: 'fr', bengali: 'bn', portuguese: 'pt',
  russian: 'ru', japanese: 'ja', german: 'de', korean: 'ko', turkish: 'tr', italian: 'it', vietnamese: 'vi', indonesian: 'id',
  urdu: 'ur', persian: 'fa', polish: 'pl', ukrainian: 'uk', dutch: 'nl', thai: 'th', greek: 'el', hebrew: 'he', romanian: 'ro',
  swedish: 'sv', tagalog: 'tl', tamil: 'ta', telugu: 'te', marathi: 'mr', malay: 'ms', hungarian: 'hu', czech: 'cs',
  cantonese: 'yue', swahili: 'sw', finnish: 'fi', danish: 'da', norwegian: 'no', latin: 'la', classical: 'el'
}

export const LANGUAGES = Object.freeze([
  'English', 'Spanish', 'Chinese', 'Hindi', 'Arabic', 'French', 'Bengali', 'Portuguese', 'Russian', 'Japanese',
  'German', 'Korean', 'Turkish', 'Italian', 'Vietnamese', 'Indonesian', 'Urdu', 'Persian', 'Polish', 'Ukrainian',
  'Dutch', 'Thai', 'Greek', 'Hebrew', 'Romanian', 'Swedish', 'Tagalog', 'Tamil', 'Telugu', 'Marathi',
  'Malay', 'Hungarian', 'Czech', 'Cantonese', 'Swahili', 'Finnish', 'Danish', 'Norwegian', 'Latin', 'Classical Greek'
])

/** "German" → "de" (subtitle and transcription language codes). */
export function languageCode(name) {
  const value = String(name || '').trim().toLowerCase()
  if (/^[a-z]{2,3}(-[a-z0-9]+)?$/.test(value)) return value.split('-')[0]
  return LANGUAGE_CODES[value.split(/[\s(]/)[0]] || ''
}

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
  if (response.status === 401) throw new Error('Kelma sign-in expired. Sign out and sign back in.')
  if (response.status === 402 || response.status === 403) throw new Error('This Kelma feature requires eligible paid or granted access.')
  if (!response.ok) {
    const message = typeof data?.error === 'string' ? data.error : typeof data?.message === 'string' ? data.message : ''
    throw new Error(message ? message.replaceAll(token, '[redacted]').slice(0, 300) : `Kelma request failed (${response.status}).`)
  }
  return data
}

const localDay = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

export function createKelmaApi(token, fetcher = fetch) {
  const get = (path, params) => kelmaRequest(params ? `${path}?${new URLSearchParams(params)}` : path, { token }, fetcher)
  const post = (path, body, options = {}) => kelmaRequest(path, { token, body: JSON.stringify(body), ...options }, fetcher)

  return {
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
    translations: async (text, { from, to }) => {
      const data = await post('/auto-translate', { text, from, to })
      return Array.isArray(data?.translations) ? data.translations.filter(item => typeof item === 'string' && item.trim()) : []
    },
    transliterate: async (text, from) => String((await post('/transliterate', { text, from }))?.transliteration || ''),
    pronunciation: async ({ text, from, deck, context }, signal) => {
      const response = await post('/pronunciation-audio', { text, from, deck, context }, { raw: true, signal })
      return response.blob()
    },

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
    library: () => get('/get-video-library'),

    // Writing the card, its audio and finding its picture take a while.
    postCard: (card, signal) => post('/post_card', card, { signal, timeoutMs: 180_000 }),
    updateCardWords: (cardId, learningWord, baseWord) => post('/update_ready_card_words', { cardId, learningWord, baseWord }),
    uploadCard: (cardId, deckName) => post('/upload_card', { cardId, deckName, forceUpload: false }),
    deleteCard: id => post('/delete_card', { id }),
    linkCardWord: (word, cardId, { from, to, deck, videoSettings }) =>
      post('/insert_known_word', { word, status: 'new', cardId, linkedDeck: deck, fromLanguage: from, toLanguage: to, videoSettings })
  }
}
