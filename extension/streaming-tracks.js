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
    const all = [...kept, ...list.map(track => ({
      url: track.url, lang: String(track.lang || '').slice(0, 16), label: String(track.label || track.lang || 'Subtitles').slice(0, 80), forced: Boolean(track.forced),
      ...(Array.isArray(track.segments) && track.segments.length > 1 ? { segments: track.segments.filter(isUrl).slice(0, 6000) } : {})
    }))]
      .filter((track, i, rows) => rows.findIndex(other => other.url === track.url) === i).slice(0, 60)
    // Full subtitles before forced-narrative ones (which only cover foreign lines).
    all.sort((a, b) => Number(Boolean(a.forced)) - Number(Boolean(b.forced)))
    byMovie[id] = all
    window.__kelmaPageSubtitles = { source, latest: id, byMovie: { ...byMovie } }
  }

  // ---- Any site: subtitle files, renditions and links its player loads ----
  const SUBTITLE_FILE = /^https?:\/\/[^\s"'<>]+?\.(vtt|webvtt|srt|ass|ssa|ttml|dfxp|ttml2)(?:[?#][^\s"'<>]*)?$/i
  const SUBTITLE_TYPE = /text\/vtt|application\/(?:ttml\+xml|x-subrip)|text\/x-ssa|text\/srt/i
  // A language code (de, de-DE, ger…), not a word that looks like one (url, src, vtt…).
  const LOCALE_SHAPE = /^[a-z]{2,3}(?:[-_][A-Za-z]{2,4})?$/
  const NOT_LANGUAGE = new Set(['url', 'uri', 'src', 'key', 'id', 'vtt', 'srt', 'ass', 'ssa', 'xml', 'dfxp', 'ttml', 'json', 'sub', 'cc', 'sdh', 'hls', 'mpd', 'web', 'api', 'cdn', 'raw', 'org', 'com', 'net', 'mp4', 'res', 'all', 'top', 'old', 'new', 'off', 'on', 'und', 'zxx', 'mul'])
  let names = null
  try { names = new Intl.DisplayNames(['en'], { type: 'language' }) } catch {}
  const LOCALE = {
    test(value) {
      if (typeof value !== 'string' || !LOCALE_SHAPE.test(value)) return false
      const base = value.split(/[-_]/)[0].toLowerCase()
      if (NOT_LANGUAGE.has(base)) return false
      try { return !names || names.of(base).toLowerCase() !== base } catch { return false }
    }
  }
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
  // Plex: its server, the viewer's token and the item playing, from the player's own requests.
  function plex(url) {
    if (typeof url !== 'string' || !/X-Plex-Token=/i.test(url)) return
    try {
      const address = new URL(url)
      const token = address.searchParams.get('X-Plex-Token')
      const item = /library(?:\/|%2F)metadata(?:\/|%2F)(\d+)/i.exec(url)?.[1]
      window.__kelmaPlex = { server: address.origin, token, item: item || window.__kelmaPlex?.item || '' }
    } catch {}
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
  // JSON with subtitle links, wherever they are: a field holding a subtitle file's
  // address (url, file, webVtt…), or a map of languages to addresses (Hulu), with
  // the language and name kept beside it. Keys that say "subtitle" or "caption"
  // count even without a file extension (Bilibili's subtitle_url).
  const LINK_HINT = /\.(?:vtt|webvtt|srt|ass|ssa|ttml|dfxp)\b|"[\w-]*(?:subtitle|caption|webvtt|texttrack|timedtext)[\w-]*"\s*:/i
  const SUBTITLE_KEY = /subtitle|caption|webvtt|vtt|srt|texttrack|timedtext|transcript/i
  const absolute = value => (typeof value === 'string' && value.startsWith('//') ? location.protocol + value : value)
  function links(value, text) {
    if (typeof text === 'string' && !LINK_HINT.test(text.slice(0, 2_000_000))) return
    const found = []
    let budget = 20_000
    const walk = (node, key = '', depth = 0, inherited = '') => {
      if (!node || typeof node !== 'object' || depth > 12 || --budget < 0 || found.length >= 40) return
      if (Array.isArray(node)) { node.forEach(item => walk(item, key, depth + 1, inherited)); return }
      const own = [node.language, node.lang, node.lan, node.locale, node.languageCode, node.language_code, node.srclang, node.code, node.Language]
        .find(item => typeof item === 'string' && LOCALE.test(item)) || ''
      const label = [node.label, node.title, node.name, node.displayName, node.languageName, node.language_name, node.lan_doc, node.langTitle, node.DisplayTitle]
        .find(item => typeof item === 'string' && item.trim()) || ''
      const forced = node.forced === true || node.isForced === true || /forced/i.test(String(node.type || node.kind || label))
      const container = SUBTITLE_KEY.test(key)
      for (const [name, raw] of Object.entries(node)) {
        const child = absolute(raw)
        if (typeof child === 'string' && isUrl(child) && (SUBTITLE_FILE.test(child) || ((SUBTITLE_KEY.test(name) || container) && !/\.(?:m3u8|mpd|mp4|m4s|ts|jpg|png|webp)(?:[?#]|$)/i.test(child)))) {
          // A map of languages to addresses: the key is the language.
          const lang = LOCALE.test(name) ? name : own || inherited || languageOf(child)
          found.push({ url: child, lang, label: LOCALE.test(name) ? name : label || lang, forced })
        } else if (child && typeof child === 'object') walk(child, name, depth + 1, LOCALE.test(name) ? name : own || inherited)
      }
    }
    walk(value)
    if (found.length) note('page', '', found, { merge: true })
  }
  // DASH: text adaptation sets, as one file (BaseURL) or as text segments
  // (SegmentTemplate with or without a timeline, SegmentList): Max, Viki, OSN+…
  const seconds = value => {
    const m = /^P(?:(\d+(?:\.\d+)?)D)?T?(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(String(value || '').trim())
    return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : 0
  }
  function manifest(text, manifestUrl) {
    try {
      if (!/<MPD[\s>]/.test(text) || !/contentType="text"|mimeType="(?:text\/vtt|application\/ttml\+xml)"|codecs="(?:wvtt|stpp)/.test(text)) return
      const xml = new DOMParser().parseFromString(text, 'application/xml')
      const mpd = xml.querySelector('MPD')
      if (!mpd) return
      const kids = (element, name) => [...element.children].filter(child => child.localName === name)
      const baseOf = (element, base) => { const own = kids(element, 'BaseURL')[0]?.textContent?.trim(); return own ? new URL(own, base).href : base }
      const total = seconds(mpd.getAttribute('mediaPresentationDuration'))
      const tracks = []
      for (const period of kids(mpd, 'Period')) {
        const periodBase = baseOf(period, baseOf(mpd, manifestUrl))
        const periodSeconds = seconds(period.getAttribute('duration')) || total
        for (const set of kids(period, 'AdaptationSet')) {
          const representation = kids(set, 'Representation')[0]
          const attr = name => representation?.getAttribute(name) ?? set.getAttribute(name) ?? ''
          const mime = attr('mimeType')
          const codecs = attr('codecs')
          const isText = set.getAttribute('contentType') === 'text' || /^(text\/vtt|application\/ttml\+xml)$/.test(mime) || /wvtt|stpp/.test(codecs)
          // (Text in MP4 boxes needs taking apart: not read yet.)
          if (!isText || /^application\/mp4$/.test(mime) || /wvtt|stpp/.test(codecs)) continue
          const base = representation ? baseOf(representation, baseOf(set, periodBase)) : baseOf(set, periodBase)
          const template = (representation && kids(representation, 'SegmentTemplate')[0]) || kids(set, 'SegmentTemplate')[0]
          const list = (representation && kids(representation, 'SegmentList')[0]) || kids(set, 'SegmentList')[0]
          let segments = []
          if (template?.getAttribute('media')) {
            const media = template.getAttribute('media')
            const fill = (number, time) => media
              .replace(/\$RepresentationID\$/g, representation?.getAttribute('id') || '')
              .replace(/\$Bandwidth\$/g, representation?.getAttribute('bandwidth') || '')
              .replace(/\$Number(?:%0(\d+)d)?\$/g, (_, width) => String(number).padStart(Number(width) || 0, '0'))
              .replace(/\$Time(?:%0(\d+)d)?\$/g, (_, width) => String(time).padStart(Number(width) || 0, '0'))
            const start = Number(template.getAttribute('startNumber') ?? 1)
            const scale = Number(template.getAttribute('timescale') || 1)
            const timeline = kids(template, 'SegmentTimeline')[0]
            if (timeline) {
              let time = 0
              let number = start
              for (const s of kids(timeline, 'S')) {
                if (s.hasAttribute('t')) time = Number(s.getAttribute('t'))
                const d = Number(s.getAttribute('d'))
                let repeat = Number(s.getAttribute('r') || 0)
                if (repeat < 0) repeat = Math.max(0, Math.ceil((periodSeconds * scale - time) / d) - 1)
                for (let i = 0; i <= repeat && segments.length < 6000; i++) { segments.push(fill(number++, time)); time += d }
              }
            } else {
              const duration = Number(template.getAttribute('duration'))
              const count = duration && periodSeconds ? Math.ceil((periodSeconds * scale) / duration) : 1
              for (let i = 0; i < Math.min(count, 6000); i++) segments.push(fill(start + i, i * duration))
            }
          } else if (list) {
            segments = kids(list, 'SegmentURL').map(item => item.getAttribute('media')).filter(Boolean)
          }
          segments = segments.map(item => new URL(item, base).href)
          const lang = set.getAttribute('lang') || attr('lang')
          const label = kids(set, 'Label')[0]?.textContent?.trim() || set.getAttribute('label') || lang
          const forced = /forced/i.test(label) || [...set.querySelectorAll('Role')].some(role => /forced/.test(role.getAttribute('value') || ''))
          if (segments.length > 1) tracks.push({ url: segments[0], segments: segments.slice(0, 6000), lang, label, forced })
          else tracks.push({ url: segments[0] || base, lang, label, forced })
        }
        if (tracks.length) break // the first period with text (later ones are ads or the next part)
      }
      if (tracks.length) note('page', '', tracks, { merge: true })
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
  // (YouTube's captions come from its player: its own requests are noted, its data isn't scanned.)
  const YOUTUBE = /(^|\.)youtube(-nocookie)?\.com$/.test(location.hostname)
  const STREAMING = YOUTUBE || /(^|\.)(netflix\.com|primevideo\.com|amazon\.[a-z.]+)$/.test(location.hostname)
  function timedtext(url) {
    if (!YOUTUBE || typeof url !== 'string' || !/\/api\/timedtext\?/.test(url)) return
    try {
      const address = new URL(url, location.href)
      const key = `${address.searchParams.get('v')}|${address.searchParams.get('lang')}|${address.searchParams.get('kind') || ''}`
      window.__kelmaTimedtext = { ...window.__kelmaTimedtext, [key]: address.href }
    } catch {}
  }
  const parse = JSON.parse
  JSON.parse = function (...args) {
    const value = parse.apply(this, args)
    try { if (STREAMING) { if (!YOUTUBE) look(value) } else links(value, args[0]) } catch {}
    return value
  }
  const json = Response.prototype.json
  Response.prototype.json = function (...args) {
    return json.apply(this, args).then(value => {
      try { if (STREAMING) { if (!YOUTUBE) look(value) } else links(value, null) } catch {}
      return value
    })
  }
  // Subtitle files the player fetches (by address or type), and DASH manifests.
  const fetchFn = window.fetch
  window.fetch = function (...args) {
    const request = fetchFn.apply(this, args)
    request.then(response => {
      try {
        plex(response.url)
        timedtext(response.url)
        if (!YOUTUBE) sniff(response.url, response.headers.get('content-type') || '')
        if (/\.mpd(?:$|[?#])/.test(response.url) || /dash\+xml/.test(response.headers.get('content-type') || '')) void response.clone().text().then(text => manifest(text, response.url), () => {})
      } catch {}
    }, () => {})
    return request
  }
  // Playlists (Disney+), fetched or requested.
  const text = Response.prototype.text
  Response.prototype.text = function (...args) {
    const url = this.url
    return text.apply(this, args).then(value => {
      plex(url)
      if (/\.m3u8(?:$|[?#])/.test(url)) playlist(value, url)
      else if (typeof value === 'string' && /^\s*(?:<\?xml[^>]*>\s*)?<MPD[\s>]/.test(value)) manifest(value, url)
      else if (!STREAMING && typeof value === 'string' && value.length < 4_000_000 && /^\s*[[{]/.test(value) && LINK_HINT.test(value)) { try { links(parse(value), value) } catch {} }
      return value
    })
  }
  const send = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', () => {
      try {
        const textual = this.responseType === '' || this.responseType === 'text'
        plex(this.responseURL)
        timedtext(this.responseURL)
        if (!STREAMING && this.responseType === 'json' && this.response) links(this.response, null)
        else if (!STREAMING && textual && /^\s*[[{]/.test(this.responseText.slice(0, 10)) && this.responseText.length < 4_000_000 && LINK_HINT.test(this.responseText)) links(parse(this.responseText), this.responseText)
        if (/\.m3u8(?:$|[?#])/.test(this.responseURL) && textual) playlist(this.responseText, this.responseURL)
        else if ((/\.mpd(?:$|[?#])/.test(this.responseURL) || /dash\+xml/.test(this.getResponseHeader('content-type') || '')) && textual) manifest(this.responseText, this.responseURL)
        else if (!STREAMING) sniff(this.responseURL, this.getResponseHeader('content-type') || '')
      } catch {}
    })
    return send.apply(this, args)
  }
})()
