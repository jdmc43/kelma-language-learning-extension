import { youtubeSource } from './kelma-subtitles.js'
import { languageCode } from './languages.js'

// Where a page's video is kept in a Kelma library: a YouTube video by its id,
// any other page by its address (the same keys as kelma.tech).
export function pageSource(url) {
  const youtube = youtubeSource(url)
  if (youtube) return { sourceKey: youtube.sourceKey, value: youtube.youtubeUrl, youtubeId: youtube.sourceKey.slice(8), page: youtube.youtubeUrl }
  try {
    const page = new URL(url)
    if (!/^https?:$/.test(page.protocol)) return null
    page.hash = ''
    return { sourceKey: `file:${page.href}`, value: page.href, youtubeId: '', page: page.href }
  } catch { return null }
}

// A video file in Kelma's player (player.html#name=…&size=…): kept on this
// computer only, by its name and size. `empty` until a file is opened.
export function playerSource(url) {
  let params
  try { params = new URLSearchParams(new URL(url).hash.slice(1)) } catch { return null }
  const name = params.get('name') || ''
  const size = params.get('size') || ''
  return name ? { sourceKey: `local:${name}:${size}`, value: name, youtubeId: '', page: '', local: true, name } : { sourceKey: 'local:', value: '', youtubeId: '', page: '', local: true, empty: true }
}

// A PDF's address (the browser's own viewer can't be read: Kelma's view can).
export function pdfAddress(url) {
  try {
    const { protocol, pathname } = new URL(url)
    return /^https?:$/.test(protocol) && (/\.pdf$/i.test(pathname) || /\/pdf\//i.test(pathname))
  } catch { return false }
}

// Run in the page (scripting.executeScript, isolated world): the subtitle tracks
// its videos carry, as text or as cues. Self-contained.
export async function readPageSubtitles() {
  const found = []
  const seen = new Set()
  for (const video of document.querySelectorAll('video')) {
    for (const element of video.querySelectorAll('track[src]')) {
      if (element.kind && !['subtitles', 'captions'].includes(element.kind)) continue
      if (seen.has(element.src)) continue
      seen.add(element.src)
      try {
        const response = await fetch(element.src, { credentials: 'include' })
        const text = response.ok ? await response.text() : ''
        if (text && text.length < 2_000_000) found.push({ lang: element.srclang || '', label: element.label || '', text })
      } catch {}
      if (found.length >= 8) return found
    }
    for (const track of video.textTracks || []) {
      if (!['subtitles', 'captions'].includes(track.kind) || !track.cues?.length) continue
      if (found.some(item => item.label === track.label && item.lang === track.language)) continue
      found.push({
        lang: track.language || '', label: track.label || '',
        cues: [...track.cues].slice(0, 10_000).map(cue => ({ start: cue.startTime, end: cue.endTime, text: String(cue.text || '') }))
      })
    }
  }
  return found
}

// Run in a YouTube page's own world: the languages of the video's captions,
// and the spoken one (YouTube's automatic captions follow the speech). Self-contained.
export function readYouTubeLanguages(videoId) {
  const candidates = [document.getElementById('movie_player')?.getPlayerResponse?.(), globalThis.ytInitialPlayerResponse]
  // (After moving between videos the page's first answer is stale.)
  const response = candidates.find(item => item?.videoDetails?.videoId === videoId)
  const tracks = response?.captions?.playerCaptionsTracklistRenderer?.captionTracks || []
  const spoken = tracks.find(track => track.kind === 'asr')?.languageCode || ''
  return { spoken: String(spoken), languages: tracks.map(track => String(track.languageCode || '')).filter(Boolean) }
}

// Run in a YouTube page's own world: the video's caption tracks, from its player
// (whose addresses carry the token YouTube now asks for), else from the page's
// first answer; and the languages YouTube translates into. Self-contained.
export async function readYouTubeCaptions(videoId) {
  const label = track => track?.name?.simpleText || (track?.name?.runs || []).map(run => run.text).join('') || track?.displayName || track?.languageName || track?.languageCode || ''
  const player = () => document.getElementById('movie_player') || document.querySelector('.html5-video-player')
  const response = () => [player()?.getPlayerResponse?.(), globalThis.ytInitialPlayerResponse].find(item => item?.videoDetails?.videoId === videoId)
  const fromPlayer = () => {
    const element = player()
    const playing = element?.getVideoData?.()?.video_id
    if (playing && playing !== videoId) return null
    const list = element?.getAudioTrack?.()?.captionTracks
    return Array.isArray(list) && list.length ? list : null
  }
  let tracks = null
  // The player lists them (with the token) a moment after the video starts.
  for (let i = 0; i < 20 && !tracks; i++) {
    const list = fromPlayer()
    if (list?.some(track => /[?&]pot=/.test(String(track.url || track.baseUrl || '')))) tracks = list
    else await new Promise(resolve => setTimeout(resolve, 200))
  }
  const renderer = response()?.captions?.playerCaptionsTracklistRenderer
  tracks ||= fromPlayer() || renderer?.captionTracks || []
  // The player's own caption requests (noted by streaming-tracks.js) carry the token too.
  const requested = globalThis.__kelmaTimedtext || {}
  const withToken = track => requested[`${videoId}|${track.languageCode}|${track.kind || ''}`] || ''
  return {
    tracks: tracks.map(track => {
      const address = String((!/[?&]pot=/.test(String(track.url || track.baseUrl || '')) && withToken(track)) || track.url || track.baseUrl || '')
      return address ? { url: new URL(address, location.href).href, lang: String(track.languageCode || ''), label: String(label(track)), asr: track.kind === 'asr' } : null
    }).filter(Boolean),
    translations: (renderer?.translationLanguages || []).map(item => ({ lang: String(item.languageCode || ''), label: String(label({ name: item.languageName }) || item.languageCode || '') })).filter(item => item.lang)
  }
}

// Run in a YouTube page's own world: one caption track as YouTube's JSON (json3),
// translated to tlang when asked. Self-contained.
export async function fetchYouTubeCaptions(url, tlang = '') {
  const address = new URL(url, location.href)
  address.searchParams.set('fmt', 'json3')
  if (tlang) address.searchParams.set('tlang', tlang)
  else address.searchParams.delete('tlang')
  if (!address.searchParams.get('c')) address.searchParams.set('c', globalThis.ytcfg?.get?.('INNERTUBE_CLIENT_NAME') || 'WEB')
  const response = await fetch(address.href, { credentials: 'include' })
  return response.ok ? (await response.text()).slice(0, 8_000_000) : ''
}

// Run in a streaming service's page, in its own world: the tracks of the
// episode playing that streaming-tracks.js noted. Self-contained.
export async function readStreamingTracks() {
  const noted = window.__kelmaPageSubtitles
  const list = noted?.byMovie?.[noted.latest]
  const out = Array.isArray(list) ? list.map(track => ({
    url: track.url, lang: track.lang, label: track.label, forced: track.forced === true, service: noted.source,
    ...(Array.isArray(track.segments) ? { segments: track.segments } : {})
  })) : []
  // Jellyfin and Emby: the text subtitles of what this browser plays, from their own API.
  try {
    const client = window.ApiClient
    if (client?.getSessions && client.serverAddress) {
      const [session] = await client.getSessions({ deviceId: client.deviceId() })
      const item = session?.NowPlayingItem
      const source = session?.PlayState?.MediaSourceId
      const token = client.accessToken?.() || ''
      for (const stream of item && source ? item.MediaStreams || [] : []) {
        if (stream.Type !== 'Subtitle' || !stream.IsTextSubtitleStream) continue
        out.push({
          url: `${client.serverAddress()}/Videos/${item.Id}/${source}/Subtitles/${stream.Index}/Stream.srt${token ? `?api_key=${encodeURIComponent(token)}` : ''}`,
          lang: String(stream.Language || ''), label: String(stream.DisplayTitle || stream.Title || stream.Language || 'Subtitles'), forced: stream.IsForced === true, service: 'jellyfin'
        })
      }
    }
  } catch {}
  // Plex: the item's subtitle streams that can be downloaded (sidecar files).
  try {
    const plex = window.__kelmaPlex
    if (plex?.server && plex.token && plex.item) {
      const response = await fetch(`${plex.server}/library/metadata/${plex.item}?X-Plex-Token=${encodeURIComponent(plex.token)}`, { headers: { accept: 'application/xml' } })
      const xml = new DOMParser().parseFromString(await response.text(), 'application/xml')
      for (const stream of xml.querySelectorAll('Stream[streamType="3"][key]')) {
        out.push({
          url: `${plex.server}${stream.getAttribute('key')}?X-Plex-Token=${encodeURIComponent(plex.token)}`,
          lang: stream.getAttribute('languageTag') || stream.getAttribute('languageCode') || '',
          label: stream.getAttribute('displayTitle') || stream.getAttribute('title') || 'Subtitles', forced: stream.getAttribute('forced') === '1', service: 'plex'
        })
      }
    }
  } catch {}
  return out
}

/** The page track in the language studied (by code), else null; full subtitles before forced ones. */
export function pickPageTrack(tracks, code) {
  if (!code) return null
  const matching = tracks.filter(track => languageCode(track.lang) === code)
  return matching.find(track => !track.forced) || matching[0] || null
}
