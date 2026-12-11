function seconds(value) {
  const match = /^(?:(\d+):)?([0-5]\d):([0-5]\d)[.,](\d{3})$/.exec(value)
  if (!match) return NaN
  return Number(match[1] || 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 1000
}

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', lrm: '\u200e', rlm: '\u200f' }

function plainText(value) {
  return value.replace(/<br\s*\/?\s*>/gi, '\n').replace(/<[^>]*>/g, '').replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, key) => {
    if (!key.startsWith('#')) return Object.hasOwn(entities, key) ? entities[key] : match
    const code = /^#x/i.test(key) ? parseInt(key.slice(2), 16) : Number(key.slice(1))
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : match
  }).trim()
}

export function parseSubtitles(source) {
  const cues = []
  for (const block of source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n[\t ]*\n/)) {
    const lines = block.trim().split('\n')
    if (/^(?:WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/.test(lines[0])) continue
    const index = lines[0].includes('-->') ? 0 : 1
    const timing = /^(\S+)\s+-->\s+(\S+)(?:\s|$)/.exec(lines[index]?.trim() || '')
    if (!timing) continue
    const start = seconds(timing[1])
    const end = seconds(timing[2])
    const text = plainText(lines.slice(index + 1).join('\n'))
    if (Number.isFinite(start) && Number.isFinite(end) && end > start && text) cues.push({ start, end, text })
  }
  return cues.sort((a, b) => a.start - b.start)
}

/** Cues read from a page's text tracks, cleaned and sorted. */
export function normalizeCues(cues) {
  return (Array.isArray(cues) ? cues : [])
    .map(cue => ({ start: Number(cue?.start), end: Number(cue?.end), text: plainText(String(cue?.text || '')) }))
    .filter(cue => Number.isFinite(cue.start) && Number.isFinite(cue.end) && cue.end > cue.start && cue.text)
    .sort((a, b) => a.start - b.start)
}

/** "1:05" or "1:02:05". */
export function clock(seconds) {
  const total = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  const rest = String(total % 60).padStart(2, '0')
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`
}

export function cuesToSrt(cues) {
  const timestamp = seconds => {
    const ms = Math.round(seconds * 1000)
    const parts = [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
    return `${parts.map(value => String(value).padStart(2, '0')).join(':')},${String(ms % 1000).padStart(3, '0')}`
  }
  return cues.map(({ start, end, text }, index) => `${index + 1}\n${timestamp(start)} --> ${timestamp(end)}\n${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}`).join('\n\n') + '\n'
}

/**
 * TTML / DFXP / IMSC (Netflix, Prime Video) -> cues. Times may be clock values
 * (00:00:01.500, or with frames 00:00:01:12), offsets (1.5s, 500ms) or ticks
 * (12345t, with ttp:tickRate). <br/> is a line break; styling is dropped.
 */
export function parseTtml(text) {
  const body = String(text || '').replace(/^\uFEFF/, '')
  const attr = (tag, name) => (new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`).exec(tag) || [])[1]
  const root = (/<tt\b[^>]*>/.exec(body) || [''])[0]
  const tickRate = Number(attr(root, 'ttp:tickRate')) || 10_000_000
  const multiplier = String(attr(root, 'ttp:frameRateMultiplier') || '1 1').split(/\s+/).map(Number)
  const frameRate = (Number(attr(root, 'ttp:frameRate')) || 30) * ((multiplier[0] / (multiplier[1] || 1)) || 1)
  const time = value => {
    const v = String(value || '').trim()
    let m
    if ((m = /^(\d+):(\d{2}):(\d{2})(?:\.(\d+))?$/.exec(v))) return +m[1] * 3600 + +m[2] * 60 + +m[3] + (m[4] ? Number(`0.${m[4]}`) : 0)
    if ((m = /^(\d+):(\d{2}):(\d{2}):(\d+(?:\.\d+)?)$/.exec(v))) return +m[1] * 3600 + +m[2] * 60 + +m[3] + Number(m[4]) / frameRate
    if ((m = /^(\d+(?:\.\d+)?)(h|m|s|ms|f|t)$/.exec(v))) return Number(m[1]) * { h: 3600, m: 60, s: 1, ms: 0.001, f: 1 / frameRate, t: 1 / tickRate }[m[2]]
    return null
  }
  const cues = []
  for (const match of body.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/g)) {
    const start = time(attr(` ${match[1]}`, 'begin'))
    let end = time(attr(` ${match[1]}`, 'end'))
    const duration = time(attr(` ${match[1]}`, 'dur'))
    if (end === null && start !== null && duration !== null) end = start + duration
    if (start === null || end === null || end <= start) continue
    const lines = plainText(match[2].replace(/<br\s*\/?>/gi, '\n')).split('\n').map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean)
    if (lines.length) cues.push({ start, end, text: lines.join('\n') })
  }
  return cues.sort((a, b) => a.start - b.start)
}

/** 'vtt' | 'srt' | 'ttml' | null for text that looks like a subtitle file. */
export function subtitleFormat(text) {
  const head = String(text || '').replace(/^\uFEFF/, '').trimStart().slice(0, 400)
  if (/^WEBVTT\b/.test(head)) return 'vtt'
  if (/^(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<tt\b/.test(head) || (/^<\?xml/.test(head) && /<tt\b/.test(String(text).slice(0, 4000)))) return 'ttml'
  if (/^\d+\s*\r?\n\s*(?:\d+:)?\d{1,2}:\d{2}[,.]\d{1,3}\s*-->/.test(head)) return 'srt'
  return null
}

/** The cues of a subtitle file in any of the formats ([] when it isn't one). */
export function parseAnySubtitles(text) {
  const format = subtitleFormat(text)
  return format === 'ttml' ? parseTtml(text) : format ? parseSubtitles(String(text)) : []
}

/** The pieces of an HLS subtitle playlist (Disney+), as addresses; null when it isn't one. */
export function subtitlePlaylistPieces(text, base) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/).map(line => line.trim())
  if (lines[0] !== '#EXTM3U' || lines.some(line => line.startsWith('#EXT-X-STREAM-INF'))) return null
  const pieces = []
  let inf = false
  for (const line of lines) {
    if (line.startsWith('#EXTINF:')) inf = true
    else if (line && !line.startsWith('#') && inf) {
      try { pieces.push(new URL(line, base).href) } catch {}
      inf = false
    }
  }
  return pieces
}

/** Cues from several pieces of one track: sorted, lines repeated at their joins once. */
export function joinCues(lists) {
  const seen = new Set()
  const out = []
  for (const cue of lists.flat()) {
    const key = `${cue.start.toFixed(2)}|${cue.end.toFixed(2)}|${cue.text}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(cue)
  }
  return out.sort((a, b) => a.start - b.start)
}
