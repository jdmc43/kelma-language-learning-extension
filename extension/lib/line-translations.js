// The translation line: each subtitle line in the learner's own language. From
// a track already in that language (the page's, or YouTube's through Kelma),
// matched by time; else translated a few lines ahead of playback.

/** A translation per cue from another track: each of its lines goes to the cue it overlaps most. */
export function alignTranslations(cues, other) {
  const out = cues.map(() => [])
  let first = 0
  for (const line of other || []) {
    const text = String(line?.text || '').replace(/\s+/g, ' ').trim()
    if (!text) continue
    while (first < cues.length && cues[first].end <= line.start) first++
    let best = -1
    let most = 0
    for (let i = first; i < cues.length && cues[i].start < line.end; i++) {
      const overlap = Math.min(cues[i].end, line.end) - Math.max(cues[i].start, line.start)
      if (overlap > most) { most = overlap; best = i }
    }
    if (best >= 0) out[best].push(text)
  }
  return out.map(parts => parts.join(' '))
}

const BATCH = 12

/**
 * @param {{ lines(texts: string[]) => Promise<string[]> } | null} options.source() translates up to 12 lines
 * @param {(fresh: Record<number, string>) => void} options.onUpdate
 */
export function createLineTranslator({ source, onUpdate }) {
  let texts = []
  let known = new Map()
  const asked = new Set()
  let generation = 0
  let pausedUntil = 0

  return {
    /** A new track: nothing is known for it yet. */
    reset(cues = []) {
      generation++
      texts = cues.map(cue => String(cue.text || '').replace(/\s+/g, ' ').trim())
      known = new Map()
      asked.clear()
      pausedUntil = 0
    },
    /** More lines at the end (live subtitles): what's known stays. */
    extend(cues = []) {
      texts = cues.map(cue => String(cue.text || '').replace(/\s+/g, ' ').trim())
    },
    get: index => known.get(index) || '',
    all: () => Object.fromEntries(known),
    /** Translations from a matched track (all at once). */
    fill(list) {
      const fresh = {}
      list.forEach((text, index) => { if (text && !known.has(index)) { known.set(index, text); fresh[index] = text; asked.add(index) } })
      if (Object.keys(fresh).length) onUpdate(fresh)
      return Object.keys(fresh).length
    },
    /** Translates the lines from..to that aren't known yet. */
    async request(from, to) {
      const provider = source()
      if (!provider || Date.now() < pausedUntil) return
      const want = []
      for (let i = Math.max(0, from); i < Math.min(texts.length, to); i++) if (texts[i] && !asked.has(i)) want.push(i)
      if (!want.length) return
      want.forEach(i => asked.add(i))
      const ticket = generation
      for (let start = 0; start < want.length; start += BATCH) {
        const batch = want.slice(start, start + BATCH)
        try {
          const result = await provider.lines(batch.map(i => texts[i]))
          if (ticket !== generation) return
          const fresh = {}
          batch.forEach((index, i) => { const text = String(result?.[i] || '').trim(); if (text) { known.set(index, text); fresh[index] = text } })
          if (Object.keys(fresh).length) onUpdate(fresh)
        } catch (err) {
          if (ticket !== generation) return
          want.slice(start).forEach(i => asked.delete(i))
          pausedUntil = Date.now() + 30_000
          throw err
        }
      }
    }
  }
}
