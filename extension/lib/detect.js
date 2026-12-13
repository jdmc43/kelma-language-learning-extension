// The media on a web page (as Kelma Media Helper's detect.js): scanPage() runs
// in every frame of the tab (scripting.executeScript, so it stays
// self-contained), summarize() turns what the frames found into the list This
// page shows: videos, audio and HLS streams to save to the Kelma library,
// YouTube videos (saved as links), and players in frames Kelma can't see into.

// Runs inside the page. Reads what the page already loaded (its resource timing
// list includes cross-origin playlists and files), its media elements, subtitle
// tracks, links, embedded frames, metadata and well-known players.
export function scanPage() {
  const absolute = value => {
    try { return value ? new URL(String(value), location.href).href : '' } catch { return '' }
  }
  const result = {
    pageUrl: location.href, title: document.title || '', lang: document.documentElement.lang || '',
    top: window === window.top, resources: [], media: [], links: [], iframes: [], meta: [], players: [],
    // A PDF (Chrome's viewer page), and roughly how much text the page has
    // (textContent needs no layout).
    contentType: document.contentType || '', textChars: window === window.top ? (document.body?.textContent || '').length : 0
  }
  try {
    for (const entry of performance.getEntriesByType('resource')) {
      result.resources.push({ url: entry.name, start: Math.round(entry.startTime), size: entry.decodedBodySize || entry.transferSize || 0 })
    }
  } catch {}
  for (const element of document.querySelectorAll('video, audio')) {
    const rect = element.getBoundingClientRect()
    result.media.push({
      tag: element.tagName.toLowerCase(),
      src: element.currentSrc || element.src || '',
      sources: [...element.querySelectorAll('source')].map(source => ({ url: absolute(source.getAttribute('src')), type: source.type || '' })).filter(source => source.url),
      tracks: [...element.querySelectorAll('track')].map(track => ({ url: absolute(track.getAttribute('src')), kind: track.kind || 'subtitles', label: track.label || '', lang: track.srclang || '' })).filter(track => track.url),
      duration: Number.isFinite(element.duration) ? element.duration : null,
      live: element.duration === Infinity,
      width: element.videoWidth || 0,
      height: element.videoHeight || 0,
      area: Math.round(rect.width * rect.height),
      shownWidth: Math.round(rect.width), // its size on the page (width is the video's own)
      protected: Boolean(element.mediaKeys)
    })
  }
  for (const link of [...document.querySelectorAll('a[href]')].slice(0, 2000)) {
    if (/\.(m3u8|mpd|mp4|m4v|webm|mov|mkv|ogv|mp3|m4a|aac|ogg|oga|opus|wav|flac|vtt|srt)(?:$|[?#])/i.test(link.href)) {
      result.links.push({ url: link.href, text: (link.textContent || '').trim().slice(0, 120) })
      if (result.links.length >= 200) break
    }
  }
  for (const frame of [...document.querySelectorAll('iframe')].slice(0, 50)) {
    const url = absolute(frame.getAttribute('src'))
    const rect = frame.getBoundingClientRect()
    // A frame whose document we cannot read belongs to another site, even when
    // its src is on this site (players are often loaded through a redirect).
    let crossOrigin = false
    try { crossOrigin = !frame.contentDocument } catch { crossOrigin = true }
    if (/^https?:/.test(url) || crossOrigin) {
      result.iframes.push({ url: /^https?:/.test(url) ? url : '', title: (frame.getAttribute('title') || '').trim().slice(0, 200), width: Math.round(rect.width), height: Math.round(rect.height), crossOrigin })
    }
  }
  for (const tag of document.querySelectorAll('meta[property], meta[name]')) {
    const key = (tag.getAttribute('property') || tag.getAttribute('name') || '').toLowerCase()
    if (/^(og:video(:url|:secure_url)?|og:audio(:url|:secure_url)?|twitter:player:stream)$/.test(key)) {
      const url = absolute(tag.getAttribute('content'))
      if (url) result.meta.push({ url, key })
    }
  }
  for (const script of [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0, 20)) {
    try {
      const queue = [JSON.parse(script.textContent || 'null')]
      while (queue.length) {
        const node = queue.shift()
        if (!node || typeof node !== 'object') continue
        if (Array.isArray(node)) { queue.push(...node); continue }
        if (node['@graph']) queue.push(node['@graph'])
        for (const key of ['contentUrl', 'embedUrl']) {
          const url = absolute(typeof node[key] === 'string' ? node[key] : '')
          if (url) result.meta.push({ url, key: `ld:${key}`, name: typeof node.name === 'string' ? node.name.slice(0, 200) : '' })
        }
        for (const key of ['video', 'audio', 'associatedMedia']) if (node[key]) queue.push(node[key])
      }
    } catch {}
  }
  // Popular players expose their sources and subtitle tracks.
  try {
    if (typeof window.jwplayer === 'function') {
      for (const element of document.querySelectorAll('.jwplayer, [id^="jwplayer"]')) {
        const player = window.jwplayer(element.id)
        const item = player?.getPlaylistItem?.()
        if (!item) continue
        result.players.push({
          player: 'jwplayer', title: String(item.title || ''),
          sources: [item.file, ...(item.sources || []).map(source => source.file)].map(absolute).filter(Boolean),
          tracks: (item.tracks || []).filter(track => /captions|subtitles/i.test(track.kind || '')).map(track => ({ url: absolute(track.file), label: track.label || '', lang: track.language || '' })).filter(track => track.url)
        })
      }
    }
  } catch {}
  try {
    const players = window.videojs?.getPlayers ? Object.values(window.videojs.getPlayers()) : []
    for (const player of players) {
      if (!player) continue
      const tracks = []
      const list = player.remoteTextTracks?.() || []
      for (let index = 0; index < list.length; index += 1) {
        const track = list[index]
        if (track?.src && /captions|subtitles/.test(track.kind || '')) tracks.push({ url: absolute(track.src), label: track.label || '', lang: track.language || '' })
      }
      result.players.push({
        player: 'videojs', title: '',
        sources: [player.currentSrc?.(), ...(player.currentSources?.() || []).map(source => source.src)].map(absolute).filter(Boolean),
        tracks
      })
    }
  } catch {}
  // Subtitle tracks a streaming player listed (streaming-tracks.js notes them):
  // this episode's (from the address), else the last one loaded.
  try {
    const noted = window === window.top ? window.__kelmaPageSubtitles : null
    if (noted && noted.byMovie && typeof noted.byMovie === 'object') {
      const episode = (/\/watch\/(\d+)/.exec(location.pathname) || [])[1] || ''
      const tracks = noted.byMovie[episode] || noted.byMovie[noted.latest] || []
      result.pageSubtitles = (Array.isArray(tracks) ? tracks : []).slice(0, 40)
        .filter(track => track && /^https?:\/\//.test(String(track.url || '')))
        .map(track => ({ url: String(track.url), label: String(track.label || '').slice(0, 80), lang: String(track.lang || '').slice(0, 16) }))
    }
  } catch {}
  return result
}

const VIDEO_EXT = new Set(['mp4', 'm4v', 'webm', 'mov', 'mkv', 'ogv'])
const AUDIO_EXT = new Set(['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wav', 'flac'])
const SEGMENT_EXT = new Set(['ts', 'm4s', 'cmfv', 'cmfa', 'fmp4'])

// 'hls' | 'dash' | 'video' | 'audio' | 'subtitles' | 'segment' | null, from the URL alone.
export function classifyUrl(raw) {
  let url
  try { url = new URL(raw) } catch { return null }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const path = url.pathname.toLowerCase()
  const ext = (path.match(/\.([a-z0-9]{2,5})$/) || [])[1] || ''
  const query = url.search.toLowerCase()
  if (ext === 'm3u8' || /\.m3u8\//.test(path) || /[?&](format|type|ext|output)=(m3u8|hls)\b/.test(query)) return 'hls'
  if (ext === 'mpd' || /[?&](format|type|ext|output)=(mpd|dash)\b/.test(query)) return 'dash'
  if (ext === 'vtt' || ext === 'srt' || /[?&](fmt|format)=(vtt|webvtt|srt)\b/.test(query)) return 'subtitles'
  if (SEGMENT_EXT.has(ext)) return 'segment'
  if (VIDEO_EXT.has(ext)) return 'video'
  if (AUDIO_EXT.has(ext)) return 'audio'
  return null
}

// From a response's Content-Type, for links without a telling extension
// (hosters often serve playlists from paths like /hls/7f3a?token=…).
export function classifyContentType(raw) {
  const type = String(raw || '').split(';')[0].trim().toLowerCase()
  if (!type) return null
  if (/mpegurl/.test(type)) return 'hls'
  if (type === 'application/dash+xml') return 'dash'
  if (type === 'text/vtt' || type === 'application/x-subrip') return 'subtitles'
  if (type === 'video/mp2t' || type === 'video/iso.segment' || type === 'audio/mp2t') return 'segment'
  if (type.startsWith('video/')) return 'video'
  if (type.startsWith('audio/')) return 'audio'
  return null
}

// Big platforms: YouTube is saved as a link (Kelma streams it embedded);
// streaming services and social networks are never downloaded from.
export const PLATFORMS = [
  { name: 'YouTube', policy: 'youtube', hosts: ['youtube.com', 'youtu.be', 'youtube-nocookie.com', 'googlevideo.com'] },
  { name: 'Netflix', policy: 'streaming', hosts: ['netflix.com', 'nflxvideo.net'] },
  { name: 'Disney+', policy: 'streaming', hosts: ['disneyplus.com', 'dssott.com', 'bamgrid.com'] },
  { name: 'Prime Video', policy: 'streaming', hosts: ['primevideo.com', 'aiv-cdn.net', 'aiv-delivery.net'] },
  { name: 'Max', policy: 'streaming', hosts: ['max.com', 'hbomax.com'] },
  { name: 'Hulu', policy: 'streaming', hosts: ['hulu.com', 'hulustream.com'] },
  { name: 'Paramount+', policy: 'streaming', hosts: ['paramountplus.com'] },
  { name: 'Peacock', policy: 'streaming', hosts: ['peacocktv.com'] },
  { name: 'Apple TV', policy: 'streaming', hosts: ['tv.apple.com'] },
  { name: 'Crunchyroll', policy: 'streaming', hosts: ['crunchyroll.com'] },
  { name: 'Spotify', policy: 'streaming', hosts: ['spotify.com', 'scdn.co'] },
  { name: 'Twitch', policy: 'platform', hosts: ['twitch.tv', 'ttvnw.net'] },
  { name: 'TikTok', policy: 'platform', hosts: ['tiktok.com', 'tiktokcdn.com', 'tiktokv.com'] },
  { name: 'Instagram', policy: 'platform', hosts: ['instagram.com', 'cdninstagram.com'] },
  { name: 'Facebook', policy: 'platform', hosts: ['facebook.com', 'fbcdn.net', 'fb.watch'] },
  { name: 'X', policy: 'platform', hosts: ['x.com', 'twitter.com', 'video.twimg.com'] },
  { name: 'Vimeo', policy: 'platform', hosts: ['vimeo.com', 'vimeocdn.com'] },
  { name: 'Dailymotion', policy: 'platform', hosts: ['dailymotion.com', 'dmcdn.net'] }
]

export function platformFor(raw) {
  let host = ''
  try { host = new URL(raw).hostname.toLowerCase() } catch { return null }
  for (const platform of PLATFORMS) {
    if (platform.hosts.some(item => host === item || host.endsWith(`.${item}`))) return { name: platform.name, policy: platform.policy }
  }
  return null
}

export function youtubeId(raw) {
  let url
  try { url = new URL(raw) } catch { return '' }
  const host = url.hostname.toLowerCase().replace(/^(www|m|music)\./, '')
  let id = ''
  if (host === 'youtu.be') id = url.pathname.slice(1)
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = url.searchParams.get('v') || (url.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/?#]+)/) || [])[1] || ''
  }
  return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : ''
}

const hostOf = raw => { try { return new URL(raw).hostname } catch { return '' } }
const pathOf = raw => { try { return new URL(raw).pathname } catch { return '' } }
const withoutHash = raw => String(raw || '').split('#')[0]
const originOf = raw => { try { return new URL(raw).origin } catch { return '' } }
const directory = raw => { try { const url = new URL(raw); return url.origin + url.pathname.replace(/[^/]*$/, '') } catch { return '' } }

function fileLabel(raw) {
  try {
    const name = decodeURIComponent(new URL(raw).pathname.split('/').filter(Boolean).pop() || '')
    return name.length > 80 ? `${name.slice(0, 77)}…` : name
  } catch { return '' }
}

// Merges per-frame scan results into { page, platform, candidates, blockedFrames, hints }.
export function summarize(frames, { tabUrl = '', tabTitle = '' } = {}) {
  const top = frames.find(frame => frame?.top) || frames[0] || { pageUrl: tabUrl, title: tabTitle }
  const pageUrl = top.pageUrl || tabUrl
  const page = {
    url: pageUrl, title: cleanTitle(top.title || tabTitle), host: hostOf(pageUrl), lang: top.lang || '',
    contentType: top.contentType || '', textChars: top.textChars || 0, scanned: frames.some(frame => frame?.top && !frame.network)
  }
  const platform = platformFor(pageUrl)
  const candidates = new Map()
  const subtitles = new Map()
  const hints = []
  const metaYoutube = []
  const streamRoots = []
  let segmentsWithoutPlaylist = false

  // The same file is often seen twice: loaded (no name) and as a <track> (named).
  const addSubtitle = (url, { label = '', lang = '' } = {}) => {
    // Players also use WebVTT for seek-bar preview images (thumbnails.vtt).
    if (!/^https?:/.test(url) || /thumb|sprite|storyboard|preview|seek/i.test(pathOf(url))) return
    const existing = subtitles.get(url)
    if (existing) {
      existing.label ||= String(label).slice(0, 80)
      existing.lang ||= String(lang).slice(0, 16)
      return
    }
    subtitles.set(url, { url, label: String(label).slice(0, 80), lang: String(lang).slice(0, 16) })
  }
  function add(url, kind, details) {
    if (!/^https?:/.test(url)) return null
    const existing = candidates.get(url)
    if (existing) {
      for (const [key, value] of Object.entries(details)) if (existing[key] == null || existing[key] === '' || existing[key] === 0) existing[key] = value
      return existing
    }
    const candidate = {
      url, kind, host: hostOf(url), label: '', duration: null, width: 0, height: 0, size: 0, protected: false,
      live: false, alternates: 0, found: 'network', order: candidates.size, referrer: '', frameTitle: '', ...details
    }
    candidates.set(url, candidate)
    return candidate
  }


  for (const frame of frames) {
    if (!frame) continue
    for (const track of frame.pageSubtitles || []) addSubtitle(track.url, track)
    const referrer = frame.pageUrl || pageUrl
    const frameProtected = (frame.media || []).some(item => item.protected)
    const byStart = [...(frame.resources || [])].sort((a, b) => a.start - b.start)
    // Players load the master playlist first, then its variants from the same
    // place: keep the first, count the rest as alternates (across all frames:
    // the network list and the player's own frame see the same stream).
    const frameRoots = []
    let hasSegments = false
    for (const resource of byStart) {
      // A URL the network already identified (by Content-Type) keeps that kind.
      const kind = resource.kind || candidates.get(resource.url)?.kind || classifyUrl(resource.url)
      const sentBy = resource.referrer || referrer
      if (kind === 'segment') { hasSegments = true; continue }
      if (kind === 'subtitles') { addSubtitle(resource.url); continue }
      if (kind === 'hls' || kind === 'dash') {
        const root = streamRoots.find(item => item.kind === kind && resource.url.startsWith(item.dir))
        if (root) {
          if (root.candidate.url !== resource.url) root.candidate.alternates += 1
          else if (!frameRoots.includes(root)) frameRoots.push(root)
          continue
        }
        const candidate = add(resource.url, kind, { referrer: sentBy, protected: frameProtected, found: frame.network ? 'network' : 'page' })
        if (candidate) {
          const root = { kind, host: candidate.host, dir: directory(resource.url), candidate }
          streamRoots.push(root)
          frameRoots.push(root)
        }
        continue
      }
      if (kind === 'video' || kind === 'audio') add(resource.url, kind, { referrer: sentBy, size: resource.size || 0, protected: frameProtected })
    }
    if (hasSegments && !frameRoots.length && !streamRoots.length) segmentsWithoutPlaylist = true

    // The biggest playing element on the frame describes its stream.
    const elements = [...(frame.media || [])].sort((a, b) => b.area - a.area)
    for (const element of elements) {
      for (const track of element.tracks || []) if (/subtitles|captions/.test(track.kind)) addSubtitle(track.url, track)
      const urls = [element.src, ...(element.sources || []).map(source => source.url)].filter(url => /^https?:/.test(url))
      for (const url of urls) {
        const kind = classifyUrl(url) || (element.tag === 'audio' ? 'audio' : 'video')
        if (kind === 'segment' || kind === 'subtitles') continue
        add(url, kind, {
          referrer, found: 'element', duration: element.duration, live: element.live, width: element.width, shownWidth: element.shownWidth || 0,
          height: element.height, protected: element.protected
        })
      }
    }
    const main = elements[0]
    if (main && !/^https?:/.test(main.src) && frameRoots.length === 1) {
      const candidate = frameRoots[0].candidate
      Object.assign(candidate, {
        duration: candidate.duration ?? main.duration, live: candidate.live || main.live,
        width: candidate.width || main.width, height: candidate.height || main.height, shownWidth: candidate.shownWidth || main.shownWidth || 0,
        protected: candidate.protected || main.protected
      })
    }
    for (const player of frame.players || []) {
      for (const track of player.tracks || []) addSubtitle(track.url, track)
      for (const url of player.sources || []) {
        const kind = classifyUrl(url)
        if (kind && kind !== 'segment' && kind !== 'subtitles') add(url, kind, { referrer, found: 'player', label: player.title || '' })
      }
    }
    for (const item of frame.meta || []) {
      // embedUrl is a player page, not a file (YouTube embeds become links below).
      if (item.key === 'ld:embedUrl') { if (youtubeId(item.url)) metaYoutube.push(item); continue }
      const kind = classifyUrl(item.url)
      if (kind === 'subtitles') addSubtitle(item.url)
      else if (kind && kind !== 'segment') add(item.url, kind, { referrer, found: 'meta', label: item.name || '' })
    }
    // Links are the weakest evidence: skip links to this page itself (a page
    // named after a file, like a wiki "File:clip.ogv" page) and wiki pages, and
    // list each file once even when older versions are linked too.
    const here = withoutHash(frame.pageUrl)
    const linkedFiles = new Set()
    for (const link of frame.links || []) {
      if (withoutHash(link.url) === here || /\/(wiki|w\/index\.php)\b|\/index\.php\b/.test(pathOf(link.url))) continue
      const kind = classifyUrl(link.url)
      if (kind === 'subtitles') { addSubtitle(link.url, { label: link.text }); continue }
      if (!kind || kind === 'segment') continue
      const file = fileLabel(link.url).replace(/^\d{8,}!/, '').toLowerCase()
      if (linkedFiles.has(file) || linkedFiles.size >= 30) continue
      linkedFiles.add(file)
      add(link.url, kind, { referrer, found: 'link', label: (link.text || '').replace(/\s+/g, ' ').trim() })
    }
  }

  // YouTube: the video itself (on youtube.com) or players embedded elsewhere.
  const youtube = []
  const seenYoutube = new Set()
  const addYoutube = (url, title) => {
    const id = youtubeId(url)
    if (!id || seenYoutube.has(id)) return
    seenYoutube.add(id)
    youtube.push({ url: `https://www.youtube.com/watch?v=${id}`, kind: 'youtube', host: 'youtube.com', label: title || 'YouTube video', id, found: 'link' })
  }
  if (platform?.policy === 'youtube') addYoutube(pageUrl, page.title.replace(/\s*-\s*YouTube$/, ''))
  const scannedOrigins = new Set(frames.filter(Boolean).map(frame => originOf(frame.pageUrl)))
  const blocked = new Map()
  const embeds = frames.flatMap(frame => (frame?.iframes || []).map(item => (typeof item === 'string' ? { url: item, title: '' } : item)))
  // Share buttons, ads and trackers are small; players are not.
  const playerSized = item => item.width == null || (item.width >= 200 && item.height >= 120)
  // Frames from other sites that were scanned (Kelma may access every site).
  const scannedForeign = frames.some(frame => frame && !frame.top && !frame.network && originOf(frame.pageUrl) !== originOf(pageUrl))
  const youtubeEmbeds = embeds.filter(item => youtubeId(item.url))
  for (const item of embeds) {
    const { url, title } = item
    if (youtubeId(url)) {
      // The embed's title names the video unless it is YouTube's default; a
      // page with a single video is usually about it.
      const named = title && !/^youtube( video)?( player)?$/i.test(title) ? title : ''
      addYoutube(url, named || (youtubeEmbeds.length === 1 && platform?.policy !== 'youtube' ? page.title : ''))
      continue
    }
    if (!playerSized(item)) continue
    const origin = originOf(url)
    // Same-site src but unreadable: the player was redirected to another site.
    if (item.crossOrigin && (!origin || origin === originOf(pageUrl))) {
      if (!scannedForeign && !blocked.has('hidden')) blocked.set('hidden', { origin: '', host: '', platform: '', hidden: true })
      continue
    }
    if (!origin || scannedOrigins.has(origin) || blocked.has(origin)) continue
    const embedded = platformFor(url)
    blocked.set(origin, { origin, host: hostOf(url), platform: embedded?.name || '' })
  }

  for (const item of metaYoutube) addYoutube(item.url, item.name || '')

  const list = []
  // On a streaming service or social network the page notice says it all.
  const platformPage = platform && platform.policy !== 'youtube'
  for (const candidate of candidates.values()) {
    const owner = platformFor(candidate.url)
    if (owner?.policy === 'youtube') continue // YouTube's own media servers: never downloaded
    if (platformPage) continue
    const reasons = []
    if (owner || (platform && platform.policy !== 'youtube')) reasons.push('platform')
    if (candidate.protected) reasons.push('protected')
    if (candidate.live) reasons.push('live')
    if (candidate.kind === 'dash') reasons.push('dash')
    list.push({
      ...candidate,
      label: candidate.label || fileLabel(candidate.url) || candidate.host,
      blocked: reasons[0] || ''
    })
  }
  const weight = item => (item.blocked ? 10 : 0) + ({ hls: 0, video: 1, dash: 2, audio: 3 }[item.kind] ?? 4)
  list.sort((a, b) => weight(a) - weight(b) || (b.duration || 0) - (a.duration || 0) || a.order - b.order)
  if (segmentsWithoutPlaylist && !list.some(item => item.kind === 'hls' || item.kind === 'dash')) hints.push('segments_only')
  return {
    page, platform, youtube, candidates: [...youtube, ...list], subtitles: [...subtitles.values()],
    blockedFrames: [...blocked.values()],
    hints
  }
}

// A page title without the site's name: "Episode 3 | Site - Tagline" ->
// "Episode 3"; "Clip - Site" -> "Clip".
export function cleanTitle(raw) {
  const title = String(raw || '').replace(/\s+/g, ' ').trim()
  const piped = title.split(' | ')[0].trim()
  if (piped !== title && piped.length >= 6) return piped
  const match = title.match(/^(.{6,}?)\s+[–—-]\s+([^|–—-]{2,40})$/)
  return match ? match[1].trim() : title
}
