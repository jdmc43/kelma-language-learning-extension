// A learner's word tables kept by the app itself (the extension without Kelma; KelmaSync keeps
// them otherwise): the same rows and operations as KelmaSync's, per language, with a cursor so
// the service's changes() works the same. Cards come from wherever the app reads them (KelmaConnect,
// AnkiConnect), as KelmaSync's card rows: { note, card, phase, scheduledDays, suspended, lastReview }.
//
//   const tables = createWordTables({ load: (code) => stored, save: (code, stored) => …, cards: (code) => […] })
//   createWordsService({ forLanguage, ...tables.serviceParts() })
import { applyOperation, emptyTables, operationError, tablesData } from './ops.js'
import { emptyWordData } from './service.js'

const cardKey = (card) => [card.phase, card.scheduledDays, Boolean(card.suspended), card.lastReview || 0].join('|')

/**
 * @param {object} input
 * @param {(code: string) => Promise<object|null>} input.load the stored tables of a language (null: none yet)
 * @param {(code: string, stored: object) => Promise<void>} input.save
 * @param {(code: string, notes: string[]) => Promise<object[]>} [input.cards] the cards of the notes the learner's words link to (notes: the stored links'; the app adds its own, e.g. a word field's)
 * @param {(code: string) => Promise<object[]>} [input.links] links worked out outside the tables (a card field's word), asked right after cards: { lemma, note, how }, and
 *   { lemma: 'user:…', note, headword } for a word the lexicon lacks (its own lemma, not stored either)
 * @param {() => number} [input.now]
 * @param {number} [input.cardsFreshMs] cards read this recently are used again (changes() reads them, then data())
 */
export function createWordTables({ load, save, cards = async () => [], links = async () => [], now = () => Date.now(), cardsFreshMs = 1000 }) {
  const open = new Map() // code → { tables, cards: Map(card → row), cardsAt: Map(card → changed) }
  let clock = 0
  // Strictly increasing (two writes in one millisecond still order).
  const tick = () => { clock = Math.max(clock + 1, now()); return clock }

  async function opened(code) {
    if (!open.has(code)) {
      open.set(code, (async () => {
        const stored = (await load(code)) || {}
        const tables = { ...emptyTables(), ...(stored.tables || {}) }
        clock = Math.max(clock, Number(stored.clock) || 0)
        return {
          tables, cards: new Map(), cardsChanged: new Map(), gone: new Map(),
          derived: new Map(), derivedChanged: new Map(), derivedLemmas: new Map(), derivedLemmasChanged: new Map(),
          cardsReadAt: null, reading: null
        }
      })().catch((err) => { open.delete(code); throw err }))
    }
    return open.get(code)
  }

  // The cards (and derived links) read again (unless just read): a card that changed gets the time
  // it was seen to.
  function readCards(code, entry, { force = false } = {}) {
    if (entry.reading) return entry.reading
    if (!force && entry.cardsReadAt !== null && now() - entry.cardsReadAt < cardsFreshMs) return Promise.resolve()
    entry.reading = readCardsNow(code, entry).finally(() => { entry.reading = null })
    return entry.reading
  }
  async function readCardsNow(code, entry) {
    const notes = [...new Set(Object.values(entry.tables.links || {}).filter((link) => !link.deleted).map((link) => link.note))]
    // (links after cards: an app works them out from the cards it just read.)
    const rows = await cards(code, notes)
    const derived = await links(code)
    entry.cardsReadAt = now()
    const seen = new Set()
    for (const row of rows || []) {
      const id = String(row.card)
      seen.add(id)
      const had = entry.cards.get(id)
      if (!had || cardKey(had) !== cardKey(row)) entry.cardsChanged.set(id, tick())
      entry.cards.set(id, { ...row, note: String(row.note) })
    }
    for (const [id, had] of [...entry.cards]) {
      if (!seen.has(id)) {
        entry.cards.delete(id)
        entry.gone.set(id, had.note)
        entry.cardsChanged.set(id, tick())
      }
    }
    // Links from the cards' fields: one that came or went is a change, as a stored link's would be.
    const next = new Map()
    for (const link of derived || []) {
      const row = { lemma: String(link.lemma), note: String(link.note), how: link.how || 'auto', at: 0 }
      next.set(`${row.lemma}\u0000${row.note}`, row)
    }
    for (const [key, row] of next) if (!entry.derived.has(key)) entry.derivedChanged.set(key, { ...row, modified: tick() })
    for (const [key, row] of entry.derived) if (!next.has(key)) entry.derivedChanged.set(key, { ...row, deleted: true, modified: tick() })
    entry.derived = next
    // Their own lemmas (a field's word the lexicon lacks), the same way.
    const lemmas = new Map()
    for (const link of derived || []) {
      if (link.headword && String(link.lemma).startsWith('user:') && !lemmas.has(String(link.lemma))) {
        lemmas.set(String(link.lemma), { lemma: String(link.lemma), headword: String(link.headword), pos: '', forms: [] })
      }
    }
    for (const [lemma, row] of lemmas) if (!entry.derivedLemmas.has(lemma)) entry.derivedLemmasChanged.set(lemma, { ...row, modified: tick() })
    for (const [lemma, row] of entry.derivedLemmas) if (!lemmas.has(lemma)) entry.derivedLemmasChanged.set(lemma, { ...row, deleted: true, modified: tick() })
    entry.derivedLemmas = lemmas
  }

  async function data(code) {
    const entry = await opened(code)
    await readCards(code, entry)
    const own = tablesData(entry.tables)
    const linked = new Set(own.links.map((link) => `${link.lemma}\u0000${link.note}`))
    const links = [...own.links, ...[...entry.derived.values()].filter((link) => !linked.has(`${link.lemma}\u0000${link.note}`))]
    const stored = new Set(own.userLemmas.map((row) => row.lemma))
    const userLemmas = [...own.userLemmas, ...[...entry.derivedLemmas.values()].filter((row) => !stored.has(row.lemma))]
    return { ...emptyWordData(), ...own, links, userLemmas, cards: [...entry.cards.values()], cursor: String(clock) }
  }

  async function changesSince(code, since) {
    const entry = await opened(code)
    await readCards(code, entry, { force: true })
    const after = Number(since) || 0
    const rows = (table) => Object.values(entry.tables[table] || {}).filter((row) => (row.modified || 0) > after)
    const changedCards = [...entry.cardsChanged].filter(([, at]) => at > after).map(([id]) => id)
    return {
      marks: rows('marks'),
      links: [...rows('links'), ...[...entry.derivedChanged.values()].filter((row) => row.modified > after)],
      forms: rows('forms'),
      userLemmas: [...rows('userLemmas'), ...[...entry.derivedLemmasChanged.values()].filter((row) => row.modified > after)],
      meanings: rows('meanings'),
      cards: changedCards.map((id) => entry.cards.get(id) || { card: id, note: entry.gone.get(id) || '', deleted: true }),
      serverTime: String(clock)
    }
  }

  async function sendOps(operations) {
    const byCode = new Map()
    for (const op of operations) {
      if (!byCode.has(op.language)) byCode.set(op.language, [])
      byCode.get(op.language).push(op)
    }
    const results = []
    for (const [code, list] of byCode) {
      const entry = await opened(code)
      for (const op of list) {
        const error = operationError(op)
        const applied = !error && applyOperation(entry.tables, op, tick())
        results.push(error ? { id: op.id, applied: false, error } : { id: op.id, applied })
        // A note linked: its cards are read on the next read (not the ones read a moment ago).
        if (applied && op.op === 'link') entry.cardsReadAt = null
      }
      await save(code, { tables: entry.tables, clock })
    }
    return { serverTime: String(clock), results }
  }

  return {
    data,
    changesSince,
    sendOps,
    /** For createWordsService (who is unused: one learner's tables). */
    serviceParts: () => ({
      data: (who, code) => data(code),
      changesSince: (who, code, since) => changesSince(code, since),
      sendOps: (who, operations) => sendOps(operations)
    }),
    /** Forgets what is open (another learner, or the tables changed elsewhere). */
    close() { open.clear() }
  }
}
