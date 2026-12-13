// The subtitle tracks a page's player loads itself. Streaming services (Netflix,
// Prime Video, Disney+) by their own track lists; any other site by what its
// player fetches: subtitle files (VTT, SRT, ASS, TTML), HLS and DASH subtitle
// renditions, and subtitle links in its JSON (Crunchyroll, Viki, Plex…). This
// script runs in the page from the start (registered by the background only
// where the learner gave Kelma access to the site) and notes the tracks
// (language, name, file address), so the panel can offer them. Videos are never
// touched: only track lists and subtitle files' addresses.
(() => {
  if (window.__kelmaStreamingTracks) return
  window.__kelmaStreamingTracks = true
  const byMovie = {}
  const isUrl = value => typeof value === 'string' && /^https?:\/\//.test(value)
  // merge: tracks found one by one (any site) join those found before on the page.
  function note(source, movieId, tracks, { merge = false } = {}) {
    const list = tracks.filter(track => isUrl(track.url)).slice(0, 60)
    if (!list.length) return
    const id = String(movieId || location.pathname + location.search)
    const kept = merge && window.__kelmaPageSubtitles?.latest === id ? byMovie[id] || [] : []
    const all = [...kept, ...list.map(track => ({ url: track.url, lang: String(track.lang || '').slice(0, 16), label: String(track.label || track.lang || 'Subtitles').slice(0, 80), forced: Boolean(track.forced) }))]
      .filter((track, i, rows) => rows.findIndex(other => other.url === track.url) === i).slice(0, 60)
    // Full subtitles before forced-narrative ones (which only cover foreign lines).
    all.sort((a, b) => Number(Boolean(a.forced)) - Number(Boolean(b.forced)))
    byMovie[id] = all
    window.__kelmaPageSubtitles = { source, latest: id, byMovie: { ...byMovie } }
  }

  // ---- Any site: subtitle files, renditions and links its player loads ----
  const SUBTITLE_FILE = /^https?:\/\/[^\s"'<>]+?\.(vtt|webvtt|srt|ass|ssa|ttml|dfxp|ttml2)(?:[?#][^\s"'<>]*)?$/i
  const SUBTITLE_TYPE = /text\/vtt|application\/(?:ttml\+xml|x-subrip)|text\/x-ssa|text\/srt/i
  const LOCALE = /^[a-z]{2,3}(?:[-_][A-Za-z]{2,4})?$/
  /** A file address's language, from the usual places (…/en-US/…, _de.vtt, ?lang=fr). */
  function languageOf(url) {
    try {
      const { pathname, searchParams } = new URL(url)
      for (const key of ['lang', 'language', 'locale', 'srclang', 'lc']) if (LOCALE.test(searchParams.get(key) || '')) return searchParams.get(key)
      const file = pathname.split('/').pop().replace(/\.[a-z0-9]+$/i, '')
      const tail = /(?:^|[._-])([a-z]{2,3}(?:[-_][A-Z]{2})?)$/.exec(file)?.[1]
      if (tail && !/^(sub|vtt|srt|eng?|cc|sdh|hi)$/i.test(tail)) return tail
      return pathname.split('/').reverse().find(part => LOCALE.test(part) && part.length <= 6) || ''
    } catch { return '' }
  }
  const sniffed = new Set()
  function sniff(url, type = '') {
    if (!isUrl(url) || sniffed.has(url)) return
    if (!SUBTITLE_FILE.test(url) && !SUBTITLE_TYPE.test(type)) return
    // (Segments of an HLS subtitle playlist are noted with their playlist.)
    if (/\/seg(?:ment)?[-_]?\d+|[-_]\d{3,}\.(?:vtt|webvtt)(?:\?|$)/i.test(url)) return
    sniffed.add(url)
    const lang = languageOf(url)
    note('page', '', [{ url, lang, label: lang || decodeURIComponent(new URL(url).pathname.split('/').pop()).slice(0, 60) }], { merge: true })
  }
  // JSON with subtitle links: objects holding a subtitle file's address and its language.
  function links(value, text) {
    if (typeof text === 'string' && !/\.(?:vtt|webvtt|srt|ass|ssa|ttml|dfxp)\b/i.test(text.slice(0, 2_000_000))) return
    const found = []
    let budget = 20_000
    const walk = (node, key = '', depth = 0) => {
      if (!node || typeof node !== 'object' || depth > 10 || --budget < 0 || found.length >= 40) return
      if (Array.isArray(node)) { node.forEach(item => walk(item, key, depth + 1)); return }
      const url = ['url', 'uri', 'src', 'file', 'href', 'link', 'path', 'location'].map(name => node[name]).find(item => isUrl(item) && SUBTITLE_FILE.test(item))
      if (url) {
        const lang = [node.language, node.lang, node.locale, node.languageCode, node.srclang, node.code, LOCALE.test(key) ? key : ''].find(item => typeof item === 'string' && LOCALE.test(item)) || languageOf(url)
        const label = [node.label, node.title, node.name, node.displayName, node.languageName, node.language_name].find(item => typeof item === 'string' && item.trim()) || lang
        found.push({ url, lang, label, forced: node.forced === true || /forced/i.test(String(label || '')) })
      }
      for (const [name, child] of Object.entries(node)) if (child && typeof child === 'object') walk(child, name, depth + 1)
    }
    walk(value)
    if (found.length) note('page', '', found, { merge: true })
  }
  // DASH: text adaptation sets with a single file (BaseURL).
  function manifest(text, baseUrl) {
    try {
      if (!/<MPD[\s>]/.test(text)) return
      const tracks = []
      for (const set of text.match(/<AdaptationSet[\s\S]*?<\/AdaptationSet>/g) || []) {
        const head = /<AdaptationSet[^>]*>/.exec(set)?.[0] || ''
        if (!/contentType="text"|mimeType="(?:text\/vtt|application\/ttml\+xml)"/.test(set)) continue
        const base = /<BaseURL[^>]*>([^<]+)<\/BaseURL>/.exec(set)?.[1]
        if (!base) continue
        const lang = /lang="([^"]+)"/.exec(head)?.[1] || ''
        const label = /label="([^"]+)"/.exec(head)?.[1] || /<Label[^>]*>([^<]+)</.exec(set)?.[1] || lang
        tracks.push({ url: new URL(base.trim(), baseUrl).href, lang, label, forced: /forced/i.test(label) || /value="forced-subtitle"/.test(set) })
      }
      if (tracks.length) note('page', '', tracks, { merge: true })
    } catch {}
  }

  // Netflix: the playback manifest's result.timedtexttracks.
  const NETFLIX_PROFILES = ['webvtt-lssdh-ios8', 'dfxp-ls-sdh', 'simplesdh', 'imsc1.1', 'nflx-cmisc']
  const firstUrl = downloadable => {
    if (!downloadable || typeof downloadable !== 'object') return ''
    if (downloadable.downloadUrls && typeof downloadable.downloadUrls === 'object') return Object.values(downloadable.downloadUrls).find(isUrl) || ''
    if (Array.isArray(downloadable.urls)) return downloadable.urls.map(item => item?.url).find(isUrl) || ''
    return ''
  }
  function netflix(result) {
    if (!Array.isArray(result?.timedtexttracks)) return false
    const tracks = []
    for (const track of result.timedtexttracks) {
      if (!track || track.isNoneTrack) continue
      const downloadables = track.ttDownloadables || {}
      const profile = NETFLIX_PROFILES.find(name => firstUrl(downloadables[name])) || Object.keys(downloadables).find(name => firstUrl(downloadables[name]))
      const url = profile ? firstUrl(downloadables[profile]) : ''
      const suffix = track.isForcedNarrative ? ' (forced)' : (track.rawTrackType === 'closedcaptions' || track.trackType === 'ASSISTIVE') ? ' (CC)' : ''
      if (url) tracks.push({ url, lang: track.language, label: `${track.languageDescription || track.language || 'Subtitles'}${suffix}`, forced: track.isForcedNarrative })
    }
    note('netflix', result.movieId ?? result.viewableId, tracks)
    return true
  }

  // Prime Video: the playback resources' subtitleUrls (and forcedNarratives).
  function prime(result) {
    if (!Array.isArray(result?.subtitleUrls) && !Array.isArray(result?.forcedNarratives)) return false
    const tracks = []
    for (const [list, forced] of [[result.subtitleUrls, false], [result.forcedNarratives, true]]) {
      for (const track of Array.isArray(list) ? list : []) {
        const suffix = forced ? ' (forced)' : String(track?.type || '').toLowerCase() === 'sdh' ? ' (CC)' : ''
        if (track) tracks.push({ url: track.url, lang: track.languageCode, label: `${track.displayName || track.languageCode || 'Subtitles'}${suffix}`, forced })
      }
    }
    note('prime', result.catalogMetadata?.catalog?.id || '', tracks)
    return true
  }

  const look = value => {
    try {
      if (!value || typeof value !== 'object') return
      const result = value.result && typeof value.result === 'object' ? value.result : value
      if (!netflix(result)) prime(result)
    } catch {}
  }

  // Disney+: the HLS master playlist lists its subtitle renditions.
  function playlist(text, baseUrl) {
    try {
      if (!/^#EXTM3U/.test(text) || !/TYPE=SUBTITLES/.test(text)) return
      const attribute = (line, name) => (new RegExp(`${name}="([^"]*)"`).exec(line) || new RegExp(`${name}=([^,]*)`).exec(line) || [])[1] || ''
      const tracks = []
      for (const line of text.split(/\r?\n/)) {
        if (!line.startsWith('#EXT-X-MEDIA:') || !/TYPE=SUBTITLES/.test(line)) continue
        const uri = attribute(line, 'URI')
        if (!uri) continue
        const forced = attribute(line, 'FORCED') === 'YES'
        const name = attribute(line, 'NAME')
        tracks.push({ url: new URL(uri, baseUrl).href, lang: attribute(line, 'LANGUAGE'), label: `${name || attribute(line, 'LANGUAGE')}${forced && !/forced/i.test(name) ? ' (forced)' : ''}`, forced })
      }
      if (/(^|\.)disneyplus\.com$/.test(location.hostname)) note('disney', (/\/(?:video|play)\/([\w-]+)/.exec(location.pathname) || [])[1] || '', tracks)
      else note('page', '', tracks, { merge: true })
    } catch {}
  }

  // JSON (Netflix, Prime), parsed either way.
  const STREAMING = /(^|\.)(netflix\.com|primevideo\.com|amazon\.[a-z.]+)$/.test(location.hostname)
  const parse = JSON.parse
  JSON.parse = function (...args) {
    const value = parse.apply(this, args)
    try { if (STREAMING) look(value); else links(value, args[0]) } catch {}
    return value
  }
  const json = Response.prototype.json
  Response.prototype.json = function (...args) {
    return json.apply(this, args).then(value => {
      try { if (STREAMING) look(value); else links(value, null) } catch {}
      return value
    })
  }
  // Subtitle files the player fetches (by address or type), and DASH manifests.
  const fetchFn = window.fetch
  window.fetch = function (...args) {
    const request = fetchFn.apply(this, args)
    request.then(response => {
      try {
        sniff(response.url, response.headers.get('content-type') || '')
        if (/\.mpd(?:$|[?#])/.test(response.url)) void response.clone().text().then(text => manifest(text, response.url), () => {})
      } catch {}
    }, () => {})
    return request
  }
  // Playlists (Disney+), fetched or requested.
  const text = Response.prototype.text
  Response.prototype.text = function (...args) {
    const url = this.url
    return text.apply(this, args).then(value => {
      if (/\.m3u8(?:$|[?#])/.test(url)) playlist(value, url)
      else if (!STREAMING && typeof value === 'string' && value.length < 4_000_000 && /\.(?:vtt|webvtt|srt|ass|ssa|ttml|dfxp)\b/i.test(value) && /^\s*[[{]/.test(value)) { try { links(parse(value), value) } catch {} }
      return value
    })
  }
  const send = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', () => {
      try {
        const textual = this.responseType === '' || this.responseType === 'text'
        if (/\.m3u8(?:$|[?#])/.test(this.responseURL) && textual) playlist(this.responseText, this.responseURL)
        else if (/\.mpd(?:$|[?#])/.test(this.responseURL) && textual) manifest(this.responseText, this.responseURL)
        else if (!STREAMING) sniff(this.responseURL, this.getResponseHeader('content-type') || '')
      } catch {}
    })
    return send.apply(this, args)
  }
})()
