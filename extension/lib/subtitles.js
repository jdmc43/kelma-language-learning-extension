import { cueLines } from './both-scripts.js'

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
  // (A romanization kept apart goes on the line under its text: lib/both-scripts.js.)
  return cues.map((cue, index) => `${index + 1}\n${timestamp(cue.start)} --> ${timestamp(cue.end)}\n${cueLines(cue).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}`).join('\n\n') + '\n'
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

/**
 * ASS / SSA (anime fansubs): the [Events] Dialogue lines, without their styling
 * ({\i1}, {\pos(…)}), \N as a line break; drawings are dropped.
 */
export function parseAss(text) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/)
  const assTime = value => {
    const m = /^(\d+):(\d{2}):(\d{2})[.:](\d{1,3})$/.exec(String(value || '').trim())
    return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] + Number(`0.${m[4]}`) : NaN
  }
  let fields = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text']
  let inEvents = false
  const cues = []
  const seen = new Set()
  for (const raw of lines) {
    const line = raw.trim()
    if (/^\[.*\]$/.test(line)) { inEvents = /^\[events\]$/i.test(line); continue }
    if (!inEvents) continue
    if (/^format\s*:/i.test(line)) { fields = line.slice(line.indexOf(':') + 1).split(',').map(field => field.trim().toLowerCase()); continue }
    if (!/^dialogue\s*:/i.test(line)) continue
    const values = line.slice(line.indexOf(':') + 1).split(',')
    const textAt = fields.indexOf('text')
    const parts = [...values.slice(0, textAt), values.slice(textAt).join(',')]
    const value = name => String(parts[fields.indexOf(name)] ?? '').trim()
    if (/\{[^}]*\\p[1-9]/.test(value('text'))) continue // a drawing, not words
    const start = assTime(value('start'))
    const end = assTime(value('end'))
    const body = value('text').replace(/\{[^}]*\}/g, '').replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' ')
      .split('\n').map(part => part.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n')
    const key = `${start}|${end}|${body}`
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !body || seen.has(key)) continue
    seen.add(key)
    cues.push({ start, end, text: body })
  }
  return cues.sort((a, b) => a.start - b.start)
}

/** SBV (YouTube's older caption files): "0:00:01.000,0:00:03.000" then the text. */
export function parseSbv(text) {
  const time = value => {
    const m = /^(\d+):(\d{2}):(\d{2})\.(\d{3})$/.exec(value.trim())
    return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000 : NaN
  }
  const cues = []
  for (const block of String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    const [timing, ...rest] = block.trim().split('\n')
    const [a, b] = String(timing || '').split(',')
    const start = time(a || '')
    const end = time(b || '')
    const body = plainText(rest.join('\n'))
    if (Number.isFinite(start) && Number.isFinite(end) && end > start && body) cues.push({ start, end, text: body })
  }
  return cues.sort((x, y) => x.start - y.start)
}

/**
 * The lines without the notes for the hard of hearing: [music], (laughs), ♪.
 * Lines left empty go.
 */
export function stripSoundNotes(cues) {
  const out = []
  for (const cue of cues || []) {
    const text = String(cue.text || '')
      .replace(/\[[^\]\n]*\]|\([^)\n]*\)|（[^）\n]*）|［[^］\n]*］/g, ' ')
      .replace(/[♪♫♩♬]+/g, ' ')
      .split('\n').map(part => part.replace(/\s+/g, ' ').replace(/^\s*[-–—]\s*$/, '').trim()).filter(Boolean).join('\n')
    if (text) out.push({ ...cue, text })
  }
  return out
}

/**
 * YouTube's caption JSON (json3): its events' pieces joined. Automatic captions
 * show each line until the next begins: overlaps are cut there.
 */
export function parseYouTubeJson3(text) {
  let data
  try { data = JSON.parse(text) } catch { return [] }
  const cues = []
  for (const event of Array.isArray(data?.events) ? data.events : []) {
    if (!Array.isArray(event?.segs) || !Number.isFinite(event.tStartMs)) continue
    const body = event.segs.map(seg => String(seg?.utf8 ?? '')).join('').replace(/[ \t]+/g, ' ').split('\n').map(line => line.trim()).filter(Boolean).join('\n')
    if (!body) continue
    const start = event.tStartMs / 1000
    cues.push({ start, end: start + (Number(event.dDurationMs) || 2000) / 1000, text: body })
  }
  cues.sort((a, b) => a.start - b.start)
  for (let i = 0; i < cues.length - 1; i++) if (cues[i].end > cues[i + 1].start && cues[i + 1].start > cues[i].start) cues[i].end = cues[i + 1].start
  return cues
}

/**
 * Bilibili's subtitle JSON: { body: [{ from, to, content }] }.
 */
export function parseBilibiliJson(text) {
  let data
  try { data = JSON.parse(text) } catch { return [] }
  return (Array.isArray(data?.body) ? data.body : [])
    .map(item => ({ start: Number(item?.from), end: Number(item?.to), text: String(item?.content ?? '').trim() }))
    .filter(cue => Number.isFinite(cue.start) && cue.end > cue.start && cue.text)
    .sort((a, b) => a.start - b.start)
}

/** 'vtt' | 'srt' | 'ttml' | 'ass' | 'sbv' | 'json3' | 'bilibili' | null for text that looks like a subtitle file. */
export function subtitleFormat(text) {
  const head = String(text || '').replace(/^\uFEFF/, '').trimStart().slice(0, 400)
  if (/^WEBVTT\b/.test(head)) return 'vtt'
  if (/^\{/.test(head)) {
    const start = String(text).slice(0, 3000)
    if (/"events"\s*:\s*\[/.test(start) && /"tStartMs"|"wireMagic"/.test(start)) return 'json3'
    if (/"body"\s*:\s*\[/.test(start) && /"from"\s*:/.test(start) && /"content"\s*:/.test(start)) return 'bilibili'
    return null
  }
  if (/^\[script info\]/i.test(head) || /^dialogue\s*:/im.test(String(text).slice(0, 20_000))) return 'ass'
  if (/^\d+:\d{2}:\d{2}\.\d{3},\d+:\d{2}:\d{2}\.\d{3}\s*\n/.test(head)) return 'sbv'
  if (/^(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<tt\b/.test(head) || (/^<\?xml/.test(head) && /<tt\b/.test(String(text).slice(0, 4000)))) return 'ttml'
  if (/^\d+\s*\r?\n\s*(?:\d+:)?\d{1,2}:\d{2}[,.]\d{1,3}\s*-->/.test(head)) return 'srt'
  return null
}

/** The cues of a subtitle file in any of the formats ([] when it isn't one). */
export function parseAnySubtitles(text) {
  const format = subtitleFormat(text)
  if (format === 'ttml') return parseTtml(text)
  if (format === 'ass') return parseAss(text)
  if (format === 'sbv') return parseSbv(text)
  if (format === 'json3') return parseYouTubeJson3(text)
  if (format === 'bilibili') return parseBilibiliJson(text)
  return format ? parseSubtitles(String(text)) : []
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
