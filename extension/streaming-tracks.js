// Streaming services (Netflix, Prime Video, Disney+): their players load each
// episode's subtitle track list themselves. This script runs in those pages from
// the start (registered by the background only where the learner gave Kelma
// access to the site) and notes the tracks (language, name, subtitle file
// address), so the panel can offer the episode's own subtitles. Videos are never
// touched: only track lists and subtitle files.
(() => {
  if (window.__kelmaStreamingTracks) return
  window.__kelmaStreamingTracks = true
  const byMovie = {}
  const isUrl = value => typeof value === 'string' && /^https?:\/\//.test(value)
  function note(source, movieId, tracks) {
    const list = tracks.filter(track => isUrl(track.url)).slice(0, 60)
    if (!list.length) return
    // Full subtitles before forced-narrative ones (which only cover foreign lines).
    list.sort((a, b) => Number(Boolean(a.forced)) - Number(Boolean(b.forced)))
    const id = String(movieId || location.pathname)
    byMovie[id] = list.map(track => ({ url: track.url, lang: String(track.lang || '').slice(0, 16), label: String(track.label || track.lang || 'Subtitles').slice(0, 80), forced: Boolean(track.forced) }))
    window.__kelmaPageSubtitles = { source, latest: id, byMovie: { ...byMovie } }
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
      note('disney', (/\/(?:video|play)\/([\w-]+)/.exec(location.pathname) || [])[1] || '', tracks)
    } catch {}
  }

  // JSON (Netflix, Prime), parsed either way.
  const parse = JSON.parse
  JSON.parse = function (...args) {
    const value = parse.apply(this, args)
    look(value)
    return value
  }
  const json = Response.prototype.json
  Response.prototype.json = function (...args) {
    return json.apply(this, args).then(value => { look(value); return value })
  }
  // Playlists (Disney+), fetched or requested.
  const text = Response.prototype.text
  Response.prototype.text = function (...args) {
    const url = this.url
    return text.apply(this, args).then(value => { if (/\.m3u8(?:$|[?#])/.test(url)) playlist(value, url); return value })
  }
  const send = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', () => {
      try {
        if (/\.m3u8(?:$|[?#])/.test(this.responseURL) && (this.responseType === '' || this.responseType === 'text')) playlist(this.responseText, this.responseURL)
      } catch {}
    })
    return send.apply(this, args)
  }
})()
