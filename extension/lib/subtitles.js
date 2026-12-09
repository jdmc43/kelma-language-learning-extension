function seconds(value) {
  const match = /^(?:(\d+):)?([0-5]\d):([0-5]\d)[.,](\d{3})$/.exec(value)
  if (!match) return NaN
  return Number(match[1] || 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 1000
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
    const text = lines.slice(index + 1).join('\n').replace(/<[^>]*>/g, '').trim()
    if (Number.isFinite(start) && Number.isFinite(end) && end > start && text) cues.push({ start, end, text })
  }
  return cues.sort((a, b) => a.start - b.start)
}
