// The words of a text with their state: each word's candidate lemmas (the lexicon, the
// learner's corrections and own lemmas), the learner's candidate (the one with a state), its
// state, how sure that is, and whether the word gets a new-lemma dot (a word whose lemma isn't
// the learner's).
//
//   const words = resolve(lines, { net, states })
//   words[0] → { line: 0, text: 'Häusern', start, end, lemma: 'de:Haus', state: 'memorizing', sure: 0.97, dot: false, candidates: […] }
import { lineWords } from './line.js'

/**
 * A lexicon with the learner's corrections and own lemmas on top.
 * @param {ReturnType<import('./net.mjs').loadNet>} net
 * @param {{ forms?: { form: string, lemma: string, action: 'add'|'remove' }[], userLemmas?: { lemma: string, headword: string, pos?: string, forms?: string[] }[] }} [theirs]
 */
export function withLearner(net, { forms = [], userLemmas = [] } = {}) {
  const keyOf = (word) => net.keyOf(word)
  const added = new Map()
  const removed = new Map()
  const push = (map, key, value) => {
    const list = map.get(key)
    if (list) list.push(value)
    else map.set(key, [value])
  }
  for (const correction of forms) push(correction.action === 'remove' ? removed : added, keyOf(correction.form), correction.lemma)
  for (const own of userLemmas) {
    push(added, keyOf(own.headword), own.lemma)
    for (const form of own.forms || []) push(added, keyOf(form), own.lemma)
  }
  const own = new Map(userLemmas.map((entry) => [entry.lemma, entry]))
  const lookup = (word) => {
    const key = keyOf(word)
    const gone = new Set(removed.get(key) || [])
    const hits = net.lookup(word).filter((hit) => !gone.has(hit.id))
    for (const id of added.get(key) || []) {
      if (hits.some((hit) => hit.id === id)) continue
      const entry = own.get(id)
      const known = net.lemma(id)
      hits.unshift({ id, lemma: entry?.headword || known?.lemma || id, pos: entry?.pos || known?.pos || '', tags: [], self: false, via: 'yours', from: net.language, confidence: 1 })
    }
    return hits
  }
  return { ...net, lookup, lemmaOf: (word) => lookup(word)[0]?.lemma || '' }
}

/**
 * @param {string[]} lines
 * @param {object} input
 * @param {{ lookup: Function, isName: Function }} input.net a net (loadNet, withBase, withLearner)
 * @param {Map<string, { state: string }>} input.states lemmaStates(…)
 */
export function resolve(lines, { net, states }) {
  const out = []
  const seen = new Map()
  lines.forEach((line, index) => {
    // A language written without spaces: its words as the net splits the line.
    for (const word of lineWords(line, net)) {
      let resolved = seen.get(word.text)
      if (!resolved) {
        const candidates = net.lookup(word.text)
        const theirs = candidates.filter((hit) => states.has(hit.id)).sort((a, b) => b.confidence - a.confidence)[0] || null
        const name = net.isName?.(word.text) || false
        resolved = {
          lemma: theirs?.id || candidates[0]?.id || null,
          state: theirs ? states.get(theirs.id).state : null,
          sure: theirs ? theirs.confidence : candidates[0]?.confidence ?? null,
          dot: !theirs && !name,
          name,
          candidates: candidates.map((hit) => ({ id: hit.id, lemma: hit.lemma, pos: hit.pos, tags: hit.tags, confidence: hit.confidence, ...(hit.lemmaSpelling ? { spelling: hit.lemmaSpelling } : {}), theirs: states.has(hit.id) }))
        }
        seen.set(word.text, resolved)
      }
      out.push({ line: index, text: word.text, start: word.start, end: word.end, ...resolved })
    }
  })
  return out
}
