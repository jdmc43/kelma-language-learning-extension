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
