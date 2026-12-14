// A learner's words worked out: their lemma states, the words of lines of text, what changed, why
// a word has its state, and their operations. The Immersion API runs it over KelmaSync's data
// (for kelmaimmersion.com, the Immersion app and the signed-in extension); the extension without
// Kelma runs the same over its own tables (and its cards), so both show exactly the same thing.
//
//   const service = createWordsService({ forLanguage, data, touch, changesSince, sendOps })
//   await service.states(who, { language, dialect })      → { language, states: { lemma: state }, cursor }
//   await service.resolve(who, { language, dialect, lines })
//   await service.changes(who, { language, dialect, since })
//   await service.explain(who, { language, dialect, word })
//   await service.ops(who, { language, dialect, operations })
//
// who: whatever the data functions need to find the learner (the API: their email).
import { lemmaStates } from './state.js'
import { resolve, withLearner } from './resolve.js'

const EMPTY = () => ({ marks: [], links: [], forms: [], userLemmas: [], meanings: [], cards: [] })

const KEYS = {
  marks: (row) => row.lemma,
  links: (row) => `${row.lemma}\u0000${row.note}`,
  forms: (row) => `${row.form}\u0000${row.lemma}`,
  userLemmas: (row) => row.lemma,
  meanings: (row) => row.lemma,
  cards: (row) => String(row.card)
}

/** Word data after changes (KelmaSync's /v2/words/data/changes): changed rows replace theirs,
 *  removed ones (deleted) go, and so do a deleted note's links and cards. */
export function mergeWordData(data, changes) {
  const out = EMPTY()
  const removedNotes = new Set(changes?.removedNotes || [])
  for (const table of Object.keys(KEYS)) {
    const rows = new Map((data?.[table] || []).map((row) => [KEYS[table](row), row]))
    for (const row of changes?.[table] || []) {
      const key = KEYS[table](row)
      if (row.deleted) rows.delete(key)
      else rows.set(key, row)
    }
    out[table] = [...rows.values()].filter((row) => !(table === 'links' || table === 'cards') || !removedNotes.has(row.note))
  }
  return out
}

export const emptyWordData = EMPTY

const plainStates = (states) => Object.fromEntries([...states].map(([lemma, info]) => [lemma, info.state]))

function noList(language, dialect) {
  const error = new Error(`No word list for ${language}${dialect ? ` (${dialect})` : ''} yet.`)
  error.statusCode = 404
  return error
}

/**
 * @param {object} input
 * @param {(language: string, dialect?: string) => Promise<{ code: string, net: object }|null>} input.forLanguage the lexicon net for a language (a dialect's with its base), or null
 * @param {(who: any, code: string) => Promise<object>} input.data the learner's word data (marks, links, forms, userLemmas, meanings, cards; cursor)
 * @param {(who: any, code: string) => void} [input.touch] after the learner's own writes: the next data() reads them
 * @param {(who: any, code: string, since: string) => Promise<object>} input.changesSince the rows changed since a cursor (with serverTime)
 * @param {(who: any, operations: object[]) => Promise<{ serverTime: string, results: object[] }>} input.sendOps applies operations (each with its language)
 * @param {string} [input.version] the lexicon's version (in answers)
 */
export function createWordsService({ forLanguage, data, touch = () => {}, changesSince, sendOps, version = '' }) {
  async function found(language, dialect) {
    const net = await forLanguage(language, dialect)
    if (!net) throw noList(language, dialect)
    return net
  }

  async function context(who, language, dialect) {
    const { code, net } = await found(language, dialect)
    const own = await data(who, code)
    return { code, data: own, states: lemmaStates(own), net: withLearner(net, own) }
  }

  return {
    context,

    /** Every lemma of the learner's in a language, with its state. */
    async states(who, { language, dialect }) {
      const { code, states, data: own } = await context(who, language, dialect)
      return { language: code, lexicon: version, states: plainStates(states), cursor: own.cursor || null }
    },

    /**
     * The words of lines of text: each word's lemma (the learner's candidate, else the most
     * likely), its state, how sure, whether it gets a new-lemma dot, and its candidates (an app
     * re-picks after a change: the first candidate with a state).
     */
    async resolve(who, { language, dialect, lines }) {
      const { code, states, net } = await context(who, language, dialect)
      return { language: code, lexicon: version, words: resolve(lines, { net, states }) }
    },

    /**
     * The lemmas whose state changed since an earlier answer's cursor, with their state now (null:
     * no longer the learner's word).
     */
    async changes(who, { language, dialect, since }) {
      const net = await forLanguage(language, dialect)
      if (!net) return { language: '', states: {}, cursor: since }
      const changed = await changesSince(who, net.code, since)
      // The data now (not a copy from before those changes).
      touch(who, net.code)
      const own = await data(who, net.code)
      const now = lemmaStates(own)
      const affected = new Set()
      for (const table of ['marks', 'links', 'meanings', 'forms', 'userLemmas']) for (const row of changed[table] || []) affected.add(row.lemma)
      const changedNotes = new Set([...(changed.cards || []).map((card) => card.note), ...(changed.removedNotes || [])])
      for (const link of own.links) if (changedNotes.has(link.note)) affected.add(link.lemma)
      return {
        language: net.code,
        states: Object.fromEntries([...affected].map((lemma) => [lemma, now.get(lemma)?.state ?? null])),
        // Forms or own lemmas changed: words may have other candidates (an app resolves again).
        ...((changed.forms || []).length || (changed.userLemmas || []).length ? { reresolve: true } : {}),
        cursor: changed.serverTime || since
      }
    },

    /** Why a word has its state: its candidates, the learner's, their marks, notes and cards. */
    async explain(who, { language, dialect, word }) {
      const { code, states, net, data: own } = await context(who, language, dialect)
      const candidates = net.lookup(word).map((hit) => {
        const info = states.get(hit.id)
        const mark = own.marks.find((row) => row.lemma === hit.id) || null
        const notes = own.links.filter((row) => row.lemma === hit.id).map((link) => ({
          note: link.note, how: link.how,
          cards: own.cards.filter((card) => card.note === link.note)
        }))
        return {
          id: hit.id, lemma: hit.lemma, pos: hit.pos, tags: hit.tags, confidence: hit.confidence,
          ...(hit.lemmaSpelling ? { spelling: hit.lemmaSpelling } : {}),
          state: info?.state ?? null, from: info?.from ?? null, mark, notes,
          meaning: own.meanings.find((row) => row.lemma === hit.id)?.meaning || '',
          forms: net.lemma?.(hit.id)?.forms?.map((form) => form.form) || []
        }
      })
      return { language: code, word, candidates }
    },

    /**
     * The learner's operations (mark, link, corrections, own words, meanings); the answer carries
     * the new states of the lemmas they touched.
     */
    async ops(who, { language, dialect, operations }) {
      const { code } = await found(language, dialect)
      const sent = operations.map((op) => ({ ...op, language: code }))
      const answer = await sendOps(who, sent)
      touch(who, code)
      const now = lemmaStates(await data(who, code))
      const touched = [...new Set(sent.map((op) => op.lemma))]
      return {
        language: code,
        results: answer.results,
        states: Object.fromEntries(touched.map((lemma) => [lemma, now.get(lemma)?.state ?? null])),
        cursor: answer.serverTime
      }
    }
  }
}

/**
 * The service as the Immersion API's /user/words/* (the requests @kelma/words' client makes),
 * for an app that works the words out itself: createWordsClient({ request: serviceRequest(…) }).
 */
export function serviceRequest(service, who, { enabled = async () => true } = {}) {
  return async function request(method, path, body) {
    const url = new URL(path, 'http://words.local')
    const query = Object.fromEntries(url.searchParams)
    const input = method === 'GET' ? query : { ...query, ...body }
    const language = String(input.language || '')
    const dialect = String(input.dialect || '')
    switch (`${method} ${url.pathname}`) {
      case 'GET /user/words/states': {
        if (!(await enabled(language, dialect))) return { enabled: false, states: {} }
        try {
          return { ...(await service.states(who, { language, dialect })), enabled: true, dialect }
        } catch (err) {
          if (err.statusCode === 404) return { enabled: false, states: {} }
          throw err
        }
      }
      case 'POST /user/words/resolve':
        return service.resolve(who, { language, dialect, lines: (input.lines || []).map(String) })
      case 'GET /user/words/changes':
        return service.changes(who, { language, dialect, since: String(input.since || '') })
      case 'GET /user/words/explain':
        return service.explain(who, { language, dialect, word: String(input.word || '') })
      case 'POST /user/words/ops':
        return service.ops(who, { language, dialect, operations: input.operations || [] })
      default:
        throw new Error(`words: no ${method} ${url.pathname}`)
    }
  }
}
