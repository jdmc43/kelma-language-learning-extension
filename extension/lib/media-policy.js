// What Kelma's website may ask the extension to download (the assistant's
// images, audio and video for cards and the library), as Kelma Media Helper's
// policy.js: never the learner's own machine or network, never YouTube or the
// streaming services' protected video, each site approved by the learner first.

// Library imports can be whole episodes (Kelma's library takes up to 1 GB).
export const MAX_RESOURCE_BYTES = 1024 * 1024 * 1024
export const CHUNK_BYTES = 1024 * 1024

// Only Kelma pages may ask for anything.
// kelmaimmersion.com: Kelma Immersion's own address (kelma.tech's Immersion pages move there).
export const KELMA_ORIGINS = ['https://kelma.tech', 'https://www.kelma.tech', 'https://rolling.kelma.tech', 'https://kelmaimmersion.com', 'https://www.kelmaimmersion.com']
export const kelmaPage = origin => KELMA_ORIGINS.includes(String(origin || ''))

function ipv4Private(host) {
  const parts = host.split('.').map(Number)
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return false
  const [a, b] = parts
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
}

function ipv6Private(host) {
  const value = host.replace(/^\[|\]$/g, '').toLowerCase()
  if (!value.includes(':')) return false
  return value === '::' || value === '::1' || /^f[cd]/.test(value) || /^fe[89ab]/.test(value) || /^::ffff:/.test(value)
}

/** The learner's own machine or local network: never reached for a Kelma page. */
export function privateHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '')
  if (!host) return true
  if (host === 'localhost' || /\.(localhost|local|internal|lan|home\.arpa|intranet|corp)$/.test(host)) return true
  if (!host.includes('.') && !host.includes(':')) return true
  return ipv4Private(host) || ipv6Private(host)
}

// Never downloaded from: YouTube (Kelma keeps YouTube videos as links) and the
// streaming services, whose video is protected.
export const NO_DOWNLOAD_HOSTS = [
  'youtube.com', 'youtu.be', 'youtube-nocookie.com', 'googlevideo.com',
  'netflix.com', 'nflxvideo.net', 'disneyplus.com', 'dssott.com', 'bamgrid.com', 'primevideo.com',
  'aiv-cdn.net', 'aiv-delivery.net', 'max.com', 'hbomax.com', 'hulu.com', 'hulustream.com',
  'paramountplus.com', 'peacocktv.com', 'tv.apple.com', 'crunchyroll.com', 'spotify.com', 'scdn.co'
]
export function noDownloadHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '')
  return NO_DOWNLOAD_HOSTS.some(item => host === item || host.endsWith(`.${item}`))
}

/** A link Kelma may download, or why not. subtitles: a subtitle file asked for as such. */
export function checkUrl(raw, { subtitles = false } = {}) {
  let url
  try { url = new URL(String(raw || '')) } catch { return { ok: false, code: 'invalid_url', message: 'That is not a valid link.' } }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false, code: 'invalid_url', message: 'Only http and https links can be downloaded.' }
  if (url.username || url.password) return { ok: false, code: 'invalid_url', message: 'Links with a username or password are not allowed.' }
  if (privateHost(url.hostname)) return { ok: false, code: 'private_network', message: 'Local and private network addresses are blocked.' }
  if (noDownloadHost(url.hostname) && !(subtitles && !/youtu|googlevideo/.test(url.hostname))) {
    return /youtu|googlevideo/.test(url.hostname)
      ? { ok: false, code: 'youtube', message: 'YouTube videos are not downloaded; add the YouTube link to the library instead.' }
      : { ok: false, code: 'streaming_service', message: 'Videos from streaming services are protected and cannot be downloaded.' }
  }
  return { ok: true, url: url.href, origin: url.origin, pattern: `${url.protocol}//${url.hostname}/*`, ...(noDownloadHost(url.hostname) ? { subtitlesOnly: true } : {}) }
}

export function byteLimit(requested) {
  const value = Number(requested)
  return Number.isFinite(value) && value > 0 ? Math.min(Math.floor(value), MAX_RESOURCE_BYTES) : MAX_RESOURCE_BYTES
}

/** "Range: bytes=a-b" for HLS byte-range segments. */
export function rangeHeader(range) {
  if (!range || typeof range !== 'object') return null
  const start = Number(range.start)
  const length = Number(range.length)
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(length) || length <= 0) return null
  return `bytes=${start}-${start + length - 1}`
}

/** The http(s) page the media was found on, sent as its Referer. */
export function referrerFor(raw) {
  try {
    const url = new URL(String(raw || ''))
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return ''
    url.hash = ''
    return url.href
  } catch { return '' }
}

// A streaming service's subtitle file is small, and never audio or video.
export const SUBTITLE_ONLY_BYTES = 2 * 1024 * 1024
export const looksLikeMedia = bytes => bytes.length >= 12 && (
  (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) || // ftyp (MP4)
  (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) || // EBML (WebM)
  (bytes[0] === 0x47 && bytes[188] === 0x47) || // MPEG-TS
  (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) || // ID3
  (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53)) // Ogg
