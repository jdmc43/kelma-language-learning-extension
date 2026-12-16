// For the apps that only show words (kelmaimmersion.com, the Immersion app, the extension signed in
// to Kelma): the Immersion API works the states out (/user/words/*); this keeps what it said and
// answers lookups. It works nothing out: a word's lemma and candidates come from `resolve`, the
// learner's lemma states from `states` and `changes`; a word shows the state of its first
// candidate that has one.
//
//   const words = createWordsClient({ request, language: 'German' })
//   if (await words.start()) await words.resolve(lines)      // false: this learner isn't on it yet
//   words.stateOf('Häusern')  → 'memorizing'      words.dotOf('Katze') → true
//   words.subscribe(() => rerender())             await words.refresh()   (changes since)
//   words.partsOf('我们今天去')  → the line split into its words as the API split it (Chinese, Japanese, Thai)

// The old names the apps' styles use (new, learning, young, mature, ignore).
export const LEGACY_STATES = Object.freeze({ unreviewed: 'new', inreview: 'learning', memorizing: 'young', stable: 'mature', ignored: 'ignore' })
export const STAGE_OF_LEGACY = Object.freeze({ new: 'unreviewed', learning: 'inreview', young: 'memorizing', mature: 'stable', known: 'stable', ignore: 'ignored' })

import { stripArabicMarks } from './keys.js'
import { lineParts } from './line.js'

const RESOLVE_LINES = 2000
const lookupKey = (text) => String(text ?? '').normalize('NFC').trim().toLowerCase()
// Apps often key a word without Arabic's optional marks (Kelma's word keys): found that way too.
const plainKey = (text) => stripArabicMarks(lookupKey(text))

/**
 * @param {object} input
 * @param {(method: string, path: string, body?: object) => Promise<any>} input.request the API (with the learner's auth)
 * @param {string} input.language Kelma's language name
 * @param {string} [input.dialect] the dialect, if the app knows it (else the learner's own)
 */
export function createWordsClient({ request, language, dialect = '' }) {
  let states = new Map()
  let cursor = null
  let enabled = false
  const words = new Map()
  const texts = new Set() // what was resolved (resolved again when the learner's forms change)
  // Each resolved line's words where the API found them (a language written without spaces: the net's split).
  const lineWords = new Map()
  const listeners = new Set()
  const query = () => new URLSearchParams({ language, ...(dialect ? { dialect } : {}) }).toString()
  const notify = () => { for (const listener of listeners) listener() }

  const patch = (changed) => {
    let any = false
    for (const [lemma, state] of Object.entries(changed || {})) {
      if (state) {
        if (states.get(lemma) !== state) { states.set(lemma, state); any = true }
      } else if (states.delete(lemma)) any = true
    }
    if (any) notify()
  }

  function entry(text) {
    return words.get(text) || words.get(lookupKey(text)) || words.get(plainKey(text)) || null
  }

  function info(text) {
    const word = entry(text)
    if (!word) return null
    const theirs = word.candidates.find((candidate) => states.has(candidate.id)) || null
    return {
      lemma: theirs?.id || word.lemma,
      state: theirs ? states.get(theirs.id) : null,
      sure: theirs ? theirs.confidence : word.candidates[0]?.confidence ?? null,
      dot: !theirs && !word.name,
      name: word.name,
      candidates: word.candidates
    }
  }

  return {
    get enabled() { return enabled },
    get cursor() { return cursor },
    get language() { return language },

    /** The learner's lemma states; false when they aren't on the new model for this language yet. */
    async start() {
      const answer = await request('GET', `/user/words/states?${query()}`)
      // Only an explicit yes (anything else, an older or unknown answer: the app keeps its old path).
      enabled = answer?.enabled === true
      if (!dialect && answer?.dialect) dialect = answer.dialect
      states = new Map(Object.entries(answer?.states || {}))
      cursor = answer?.cursor || null
      notify()
      return enabled
    },

    /** Resolves lines of text (a video's subtitles, a page): their words' lemmas and candidates. */
    async resolve(lines) {
      const list = [...new Set((lines || []).map((line) => String(line ?? '')).filter((line) => line.trim()))]
      for (let start = 0; start < list.length; start += RESOLVE_LINES) {
        const batch = list.slice(start, start + RESOLVE_LINES)
        const answer = await request('POST', '/user/words/resolve', { language, ...(dialect ? { dialect } : {}), lines: batch })
        const spans = new Map(batch.map((line) => [line, []]))
        for (const word of answer?.words || []) {
          if (Number.isInteger(word.start) && Number.isInteger(word.end)) spans.get(batch[word.line])?.push({ text: word.text, start: word.start, end: word.end })
        }
        for (const [line, found] of spans) lineWords.set(line, found)
        for (const word of answer?.words || []) {
          const value = { lemma: word.lemma, name: Boolean(word.name), candidates: word.candidates || [] }
          texts.add(word.text)
          words.set(word.text, value)
          if (!words.has(lookupKey(word.text))) words.set(lookupKey(word.text), value)
          if (!words.has(plainKey(word.text))) words.set(plainKey(word.text), value)
        }
      }
      notify()
    },

    /** Words not resolved yet (the app's own tokens): resolved now. */
    async ensure(texts) {
      const missing = [...new Set((texts || []).filter((text) => text && !entry(text)))]
      if (missing.length) await this.resolve(missing)
    },

    has: (text) => Boolean(entry(text)),
    /**
     * A resolved line as parts in order, [{ text, word }], its words as the API found them (a language written
     * without spaces split by the lexicon's words: 我们|今天|去); null when the line wasn't resolved.
     */
    partsOf(line) {
      const found = lineWords.get(String(line ?? ''))
      return found ? lineParts(String(line ?? ''), found) : null
    },
    /** A word's lemma, state, how sure, dot and candidates (null: not resolved). */
    info,
    /** A word's state: unreviewed, inreview, memorizing, stable, ignored, or null. */
    stateOf: (text) => info(text)?.state ?? null,
    /** The same in the old names (new, learning, young, mature, ignore). */
    legacyStateOf: (text) => LEGACY_STATES[info(text)?.state] || null,
    /** Whether a word gets the new-lemma dot (its lemma isn't the learner's; names don't). */
    dotOf: (text) => Boolean(info(text)?.dot),
    stateOfLemma: (lemma) => states.get(lemma) ?? null,

    /** The learner acted (accepted a card, marked a word): shown at once; the API confirms. */
    set(lemma, state) {
      patch({ [lemma]: state })
    },

    /** The states that changed since the last answer (a review elsewhere, another app). */
    async refresh() {
      if (!cursor) return this.start()
      const answer = await request('GET', `/user/words/changes?${query()}&since=${encodeURIComponent(cursor)}`)
      cursor = answer?.cursor || cursor
      // The learner's forms or own lemmas changed: the words may have other candidates now.
      if (answer?.reresolve && texts.size) {
        words.clear()
        await this.resolve([...texts])
      }
      patch(answer?.states)
    },

    /** Why a word has its state (the API's explain): its candidates with their marks, notes and cards. */
    explain: (text) => request('GET', `/user/words/explain?${query()}&word=${encodeURIComponent(String(text ?? ''))}`),

    /**
     * Whether a word's color follows its cards: its lemma has a linked card that counts (not
     * suspended), so that card's next review replaces a color the learner sets now. An app warns
     * before a mark only then.
     */
    async followsCards(text) {
      const lemma = info(text)?.lemma
      const answer = await this.explain(text)
      const candidates = answer?.candidates || []
      const theirs = candidates.find((candidate) => candidate.id === lemma) || candidates.find((candidate) => candidate.state) || null
      return Boolean(theirs?.notes?.some((note) => (note.cards || []).some((card) => !card.suspended)))
    },

    /** Operations (mark, link, corrections, own words, meanings); the answer's states are applied. */
    async ops(operations) {
      const answer = await request('POST', '/user/words/ops', { language, ...(dialect ? { dialect } : {}), operations })
      patch(answer?.states)
      return answer
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
}
