// The free media Kelma puts on a card, from the same places: a human recording
// of the word (Wiktionary's page for it, or for Moroccan Darija Commons'
// recordings — anki_ai_fastify services/wikimedia-pronunciation.js) and a free
// picture from Wikimedia Commons with its credit (utils/stock_photos.js). No
// account, no key; Wikimedia lets any page read them.
import { languageCode } from './languages.js'
import { wavBase64 } from './tab-audio.js'

const AUDIO_EXTENSION = /\.(?:ogg|oga|wav|mp3|opus|flac)$/i
const MAX_DOWNLOAD = 5 * 1024 * 1024
const TIMEOUT = 10_000

// Lingua Libre names its files with these (Kelma's utils/language_codes.js).
const LANGUAGE_TAGS = {
  en: ['en', 'eng'], es: ['es', 'spa'], zh: ['zh', 'zho', 'chi'], hi: ['hi', 'hin'], ar: ['ar', 'ara'], fr: ['fr', 'fra', 'fre'],
  bn: ['bn', 'ben'], pt: ['pt', 'por'], ru: ['ru', 'rus'], ja: ['ja', 'jpn'], de: ['de', 'deu', 'ger'], ko: ['ko', 'kor'],
  tr: ['tr', 'tur'], it: ['it', 'ita'], vi: ['vi', 'vie'], id: ['id', 'ind'], ur: ['ur', 'urd'], fa: ['fa', 'fas', 'per'],
  pl: ['pl', 'pol'], uk: ['uk', 'ukr'], nl: ['nl', 'nld', 'dut'], th: ['th', 'tha'], el: ['el', 'ell', 'gre'], he: ['he', 'heb'],
  ro: ['ro', 'ron', 'rum'], sv: ['sv', 'swe'], tl: ['tl', 'tgl'], ta: ['ta', 'tam'], te: ['te', 'tel'], mr: ['mr', 'mar'],
  ms: ['ms', 'msa', 'may'], hu: ['hu', 'hun'], cs: ['cs', 'ces', 'cze'], yue: ['yue'], sw: ['sw', 'swa'], fi: ['fi', 'fin'],
  da: ['da', 'dan'], no: ['no', 'nor'], la: ['la', 'lat']
}
const MOROCCAN = new Set(['moroccan', 'moroccan darija', 'darija'])
export const isMoroccanDarija = (language, dialect) => String(language || '').trim().toLowerCase() === 'arabic' && MOROCCAN.has(String(dialect || '').trim().toLowerCase())

const stripHtml = value => String(value || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&#0*39;|&apos;/gi, "'").replace(/&quot;/gi, '"').replace(/\s+/g, ' ').trim().slice(0, 300)
const filenameKey = value => String(value || '').normalize('NFC').toLocaleLowerCase('en-US').replace(AUDIO_EXTENSION, '').replace(/[\s_]+/g, '-').replace(/[^\p{L}\p{N}-]+/gu, '')

/** How well a recording's file name fits the word (Kelma's scoreAudioCandidate). */
export function scoreAudioCandidate(filename, code, word) {
  if (!AUDIO_EXTENSION.test(String(filename || ''))) return -1
  const key = filenameKey(filename)
  const wordKey = filenameKey(word)
  const exact = `${code.toLowerCase()}-${wordKey}`
  if (key === exact) return 100
  if (new RegExp(`^${exact.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-?\\d*$`, 'u').test(key)) return 95
  if (key.startsWith(`${code.toLowerCase()}-`) && key.includes(wordKey)) return 80
  if (key.startsWith('ll-') && key.endsWith(`-${wordKey}`) && (LANGUAGE_TAGS[code] || [code]).some(tag => key.includes(`-${tag}-`))) return 60
  if (key.startsWith(`${code.toLowerCase()}-`)) return 40
  return -1
}
function scoreMoroccanCandidate(filename, phrase) {
  if (!AUDIO_EXTENSION.test(String(filename || ''))) return -1
  const key = filenameKey(filename)
  const phraseKey = filenameKey(phrase)
  if (!(key.includes('ary') || key.includes('moroccan-arabic')) || !phraseKey) return -1
  if (key.endsWith(`-${phraseKey}`)) return 100
  if (key.includes(`-${phraseKey}-`) || key.includes(phraseKey)) return 80
  return -1
}

/** One word (or one lexical item): recordings exist for words, not phrases. */
export function isSingleLexicalItem(value) {
  const text = String(value || '').trim()
  if (!text) return false
  try {
    return [...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)].filter(part => part.isWordLike).length <= 1
  } catch {
    return !/\s/u.test(text)
  }
}

async function getJson(url, fetcher) {
  const response = await fetcher(url, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT) })
  if (!response.ok) throw new Error(`Wikimedia (${response.status})`)
  return response.json()
}
async function download(url, fetcher) {
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'upload.wikimedia.org') throw new Error('Unexpected Wikimedia host')
  const response = await fetcher(parsed, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT) })
  if (!response.ok) throw new Error(`Wikimedia (${response.status})`)
  if (Number(response.headers.get('content-length') || 0) > MAX_DOWNLOAD) throw new Error('Too large')
  const data = new Uint8Array(await response.arrayBuffer())
  if (!data.byteLength || data.byteLength > MAX_DOWNLOAD) throw new Error('Too large')
  return data
}

function sourceOf(page, info) {
  const metadata = info?.extmetadata || {}
  return {
    type: 'wikimedia',
    label: 'Wikimedia Commons',
    artist: stripHtml(metadata.Artist?.value || metadata.Credit?.value) || 'Wikimedia Commons contributor',
    license: stripHtml(metadata.LicenseShortName?.value) || 'Wikimedia Commons license',
    licenseUrl: String(metadata.LicenseUrl?.value || '').slice(0, 500),
    url: String(info?.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title)}`).slice(0, 1000),
    file: String(page?.title || '').replace(/^File:/i, '').slice(0, 300)
  }
}

async function pageCandidates(code, word, fetcher) {
  const params = new URLSearchParams({ action: 'parse', page: word, prop: 'images', format: 'json', formatversion: '2', origin: '*' })
  const data = await getJson(`https://${code}.wiktionary.org/w/api.php?${params}`, fetcher)
  return (Array.isArray(data?.parse?.images) ? data.parse.images : [])
    .map(filename => ({ filename, score: scoreAudioCandidate(filename, code, word) }))
    .filter(candidate => candidate.score >= 0)
    .sort((a, b) => b.score - a.score || a.filename.length - b.filename.length)
    .slice(0, 20)
}
async function commonsFiles(candidates, fetcher) {
  if (!candidates.length) return []
  const params = new URLSearchParams({ action: 'query', titles: candidates.map(({ filename }) => `File:${filename}`).join('|'), prop: 'imageinfo', iiprop: 'url|mime|size|extmetadata', format: 'json', formatversion: '2', origin: '*' })
  const data = await getJson(`https://commons.wikimedia.org/w/api.php?${params}`, fetcher)
  const scores = new Map(candidates.map(({ filename, score }) => [`File:${filename}`.toLowerCase(), score]))
  return (Array.isArray(data?.query?.pages) ? data.query.pages : [])
    .map(page => ({ page, info: page?.imageinfo?.[0], score: scores.get(String(page?.title || '').toLowerCase()) ?? -1 }))
    .filter(({ page, info, score }) => !page?.missing && info?.url && score >= 0)
    .sort((a, b) => b.score - a.score || Number(a.info?.size || 0) - Number(b.info?.size || 0))
}
async function moroccanFiles(phrase, fetcher) {
  const safe = String(phrase || '').replace(/["\\]/g, ' ').trim()
  if (!safe) return []
  const found = new Map()
  for (const search of [`filetype:audio "${safe}" "Moroccan Arabic"`, `filetype:audio "${safe}" intitle:ary`]) {
    const params = new URLSearchParams({ action: 'query', generator: 'search', gsrsearch: search, gsrnamespace: '6', gsrlimit: '20', prop: 'imageinfo', iiprop: 'url|mime|size|extmetadata', format: 'json', formatversion: '2', origin: '*' })
    const data = await getJson(`https://commons.wikimedia.org/w/api.php?${params}`, fetcher)
    for (const page of Array.isArray(data?.query?.pages) ? data.query.pages : []) {
      const info = page?.imageinfo?.[0]
      const score = scoreMoroccanCandidate(page?.title, phrase)
      if (!page?.missing && info?.url && score >= 0) found.set(page.title, { page, info, score })
    }
  }
  return [...found.values()].sort((a, b) => b.score - a.score || Number(a.info?.size || 0) - Number(b.info?.size || 0))
}

/** Loud enough to be a recording (Kelma's isAudibleAudio, on 16-bit samples). */
export function audible(samples, sampleRate) {
  if (!samples?.length || !sampleRate) return false
  let peak = 0
  let sum = 0
  let active = 0
  for (const value of samples) {
    const level = Math.abs(value) * 32768
    if (level > peak) peak = level
    sum += level * level
    if (level >= 160) active++
  }
  return samples.length / sampleRate >= 0.05 && active / sampleRate >= 0.04 && peak >= 160 && Math.sqrt(sum / samples.length) >= 18
}

/**
 * A human recording of the word: { data (base64 WAV), ext: 'wav', source } or null.
 * toWav(bytes) decodes a recording into a WAV clip ({ data, samples, sampleRate }).
 */
export async function wikimediaPronunciation({ text, language, dialect = '', toWav, fetcher = fetch }) {
  const word = String(text || '').normalize('NFC').replace(/\s+/g, ' ').trim().replace(/^[\p{P}]+|[\p{P}]+$/gu, '')
  if (!word || !toWav) return null
  const moroccan = isMoroccanDarija(language, dialect)
  // A dialect's word is the dialect's: recordings are of the standard language (and of Moroccan Darija).
  if (String(dialect || '').trim() && !moroccan) return null
  const code = languageCode(language)
  if (moroccan ? word.length > 150 : (!code || !isSingleLexicalItem(word) || word.length > 100)) return null
  const files = moroccan ? await moroccanFiles(word, fetcher) : await commonsFiles(await pageCandidates(code, word, fetcher), fetcher)
  for (const { page, info } of files.slice(0, 6)) {
    try {
      const clip = await toWav(await download(info.url, fetcher))
      if (clip && audible(clip.samples, clip.sampleRate)) return { data: clip.data, ext: 'wav', source: sourceOf(page, info) }
    } catch {
      // Another recording from the same page, then none.
    }
  }
  return null
}

/** A free picture for the word from Wikimedia Commons: { data, ext, attribution } or null (Kelma's fetchWikimediaPhoto). */
export async function wikimediaPhoto({ query, page = 1, fetcher = fetch }) {
  const search = String(query || '').trim()
  if (!search) return null
  try {
    const params = new URLSearchParams({
      action: 'query', format: 'json', formatversion: '2', generator: 'search', gsrsearch: search, gsrnamespace: '6',
      gsrlimit: '10', gsroffset: String((Math.max(1, page) - 1) * 10), prop: 'imageinfo', iiprop: 'url|mime|extmetadata', iiurlwidth: '800', origin: '*'
    })
    const data = await getJson(`https://commons.wikimedia.org/w/api.php?${params}`, fetcher)
    const pages = (Array.isArray(data?.query?.pages) ? data.query.pages : []).sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    for (const row of pages) {
      const info = row?.imageinfo?.[0]
      const mime = String(info?.mime || '').toLowerCase()
      const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[mime]
      if (!ext) continue
      const bytes = await download(info.thumburl || info.url, fetcher).catch(() => null)
      if (!bytes) continue
      const metadata = info.extmetadata || {}
      const artist = stripHtml(metadata.Artist?.value || metadata.Credit?.value)
      const license = stripHtml(metadata.LicenseShortName?.value || metadata.UsageTerms?.value)
      const https = value => { try { const url = new URL(String(value || '')); return url.protocol === 'https:' ? url.toString() : '' } catch { return '' } }
      let binary = ''
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      return {
        data: btoa(binary),
        ext: /\.png$/i.test(new URL(info.thumburl || info.url).pathname) ? 'png' : /\.webp$/i.test(new URL(info.thumburl || info.url).pathname) ? 'webp' : (ext === 'png' ? 'png' : 'jpg'),
        attribution: { text: [artist ? `Image by ${artist}` : 'Wikimedia Commons', license].filter(Boolean).join(' · '), sourceUrl: https(info.descriptionurl || info.url), license, licenseUrl: https(metadata.LicenseUrl?.value) }
      }
    }
  } catch {
    // A missing picture never stops a card.
  }
  return null
}

/**
 * A recording decoded into a WAV clip (mono, 22.05 kHz) that every player plays:
 * { data (base64), samples, sampleRate }. In the panel (Web Audio).
 */
export async function decodeToWav(bytes, rate = 22050) {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  const decoded = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(buffer)
  const length = Math.max(1, Math.ceil(decoded.duration * rate))
  const context = new OfflineAudioContext(1, length, rate)
  const source = context.createBufferSource()
  source.buffer = decoded
  source.connect(context.destination)
  source.start()
  const samples = (await context.startRendering()).getChannelData(0)
  const ints = new Int16Array(samples.length)
  for (let i = 0; i < samples.length; i++) ints[i] = Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767)))
  return { data: wavBase64(ints, rate), samples, sampleRate: rate }
}
