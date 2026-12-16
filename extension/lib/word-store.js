import { storeGet, storeSet } from './store.js'
import { createWordList, wordKey } from './words.js'
import { createWordsClient, STAGE_OF_LEGACY } from '../vendor/kelma-words/client.js'

// The learner's words in the language they study: their learning states and
// meanings. A Kelma account keeps them on kelma.tech (shared with Kelma's apps);
// a third-party sync account keeps them in this browser.

// (Returns what changed: [key, patch or null].)
function applyState(list, key, state) {
  const parts = key.split(' ')
  const now = new Date().toISOString()
  const changes = []
  const set = (k, patch) => { list.set(k, patch); changes.push([k, patch]) }
  if (state === null) {
    set(key, null)
    if (parts.length > 1) parts.forEach(part => set(part, null))
    return changes
  }
  const head = parts.length > 1 ? key : list.headOf(key)
  set(key, { learnStatus: state, lastUpdated: now, cardId: 'manual', formOf: head })
  // A phrase colours each of its words too.
  if (parts.length > 1) parts.forEach(part => set(part, { learnStatus: state, lastUpdated: now, cardId: 'manual', formOf: key }))
  return changes
}

/**
 * A card was added: its word and the forms that came with it take its state at once
 * (kelma.tech's applyAddedWords), each pointing to the word (its lemma for the dots).
 * words: [{ form, description?, translation? }]; rootText: the card's word.
 */
export function applyAddedWords(list, words, options = {}) {
  return addedChanges(list, words, options).map(([key]) => key)
}
function addedChanges(list, words, { status = 'new', rootText = '', cardId = '' } = {}) {
  const now = new Date().toISOString()
  const root = wordKey(rootText)
  const id = String(cardId || 'upload')
  const changed = []
  for (const word of [...(words || []), ...(root ? [{ form: rootText }] : [])]) {
    const key = wordKey(word?.form)
    if (!key) continue
    const patch = {
      learnStatus: status, lastUpdated: now, cardId: id, formOf: root || key,
      ...(word?.description ? { description: word.description } : {}),
      ...(word?.translation && !list.entry(key)?.meaning ? { meaning: word.translation } : {})
    }
    list.set(key, patch)
    changed.push([key, patch])
  }
  return changed
}

// A change made here, until Kelma has it: a reload that began before Kelma saved
// it (or, when when isn't known, within this long) keeps it, over what Kelma adds.
const UNSAVED_MS = 30_000

/**
 * A Kelma account's words, on kelma.tech. videoSettings: the learner's kelma.tech
 * settings (or a function giving the latest: Auto Forms and Auto Meaning are read
 * when a word is saved). onPending(): Kelma is still writing a word's forms or meaning.
 */
export function kelmaWords(api, { from, to, videoSettings, extra = () => ({}), onPending = () => {} }) {
  let list = createWordList({}, from)
  const settings = () => (typeof videoSettings === 'function' ? videoSettings() : videoSettings)
  // key -> { patch (null: removed), at, savedBy }: savedBy, the loads begun before Kelma saved it
  const unsaved = new Map()
  let loads = 0
  const remember = changes => {
    const at = Date.now()
    for (const [key, patch] of changes) {
      const before = unsaved.get(key)
      unsaved.set(key, { patch: patch && before?.patch && !before.savedBy ? { ...before.patch, ...patch } : patch, at, savedBy: 0 })
    }
    return changes.map(([key]) => key)
  }
  const saved = keys => { for (const key of keys) { const item = unsaved.get(key); if (item) item.savedBy = loads } }
  const forget = keys => keys.forEach(key => unsaved.delete(key))
  return {
    get list() { return list },
    async load() {
      const ticket = ++loads
      const started = Date.now()
      const next = createWordList(await api.knownWords(from), from)
      for (const [key, { patch, at, savedBy }] of unsaved) {
        if ((savedBy && ticket > savedBy) || started - at > UNSAVED_MS) { unsaved.delete(key); continue }
        next.set(key, patch)
      }
      list = next
      return list
    },
    async setState(text, state) {
      const key = wordKey(text)
      if (!key) return
      const meaning = list.entry(list.headOf(key))?.meaning || ''
      const keys = remember(applyState(list, key, state))
      let result
      try {
        result = await api.setWordState(key, state, { from, to, videoSettings: settings() })
      } catch (err) {
        forget(keys)
        throw err
      }
      saved(keys)
      if (state === null) return
      // The forms Kelma added with the word (its automatic forms) take its state.
      for (const added of Array.isArray(result?.addedWords) ? result.addedWords : []) {
        const form = wordKey(added?.form)
        if (!form) continue
        list.set(form, {
          learnStatus: state, cardId: 'manual', lastUpdated: new Date().toISOString(),
          formOf: key.includes(' ') ? key : (list.entry(form)?.formOf || key),
          meaning: meaning || list.entry(form)?.meaning || String(added.translation || '')
        })
      }
      // Auto Forms and Auto Meaning: Kelma writes them after answering.
      if (result?.formsPending || result?.meaningPending) onPending()
    },
    async setMeaning(text, meaning) {
      const head = list.headOf(text)
      if (!head) return
      const patch = { meaning, lastUpdated: new Date().toISOString() }
      list.set(head, patch)
      const keys = remember([[head, patch]])
      try {
        await api.saveMeaning(head, meaning, { from, status: list.entry(head)?.learnStatus })
      } catch (err) {
        forget(keys)
        throw err
      }
      saved(keys)
    },
    // (Kelma links them on its side: here they show at once, and stay through a reload until it has.)
    applyAdded(words, options) {
      return remember(addedChanges(list, words, options))
    },
    // (extra: the video's dialect and the deck, when there are.)
    suggestions: text => api.translations(text, { from, to, ...extra() })
  }
}

/**
 * A Kelma account on the new model (the API works the learner's words out, /user/words/*):
 * a word's state and new-lemma dot come from the API (@kelma/words' client), nothing is worked
 * out here; the word list above stays for phrases, meanings and saving (the API answers those
 * from the new model too). For a learner not on it yet, exactly kelmaWords.
 */
export function kelmaModelWords(api, options) {
  const legacy = kelmaWords(api, options)
  const client = createWordsClient({ request: api.words, language: options.from, dialect: options.dialect || '' })
  let enabled = false
  const view = list => ({
    ...list,
    stateOf: word => (client.has(word) ? client.legacyStateOf(word) : list.stateOf(word))
  })
  // The learner acted on a word: its lemma (all its forms) shows the state at once.
  const shown = (text, status) => {
    const lemma = enabled && client.info(text)?.lemma
    if (lemma) client.set(lemma, STAGE_OF_LEGACY[status] || 'unreviewed')
  }
  return {
    get list() { return enabled ? view(legacy.list) : legacy.list },
    /** The API's words (null when the learner isn't on the new model). */
    get model() { return enabled ? client : null },
    async load() {
      await legacy.load()
      if (!enabled) enabled = await client.start().catch(() => false)
      return this.list
    },
    /** A text's lines (a track's subtitles, a page): their words resolved by the API. */
    async resolve(lines) {
      if (enabled) await client.resolve(lines)
    },
    async refresh() {
      if (enabled) await client.refresh()
    },
    async setState(text, state) {
      await legacy.setState(text, state)
      if (enabled) {
        if (state) shown(text, state)
        await client.refresh().catch(() => {})
      }
    },
    setMeaning: (text, meaning) => legacy.setMeaning(text, meaning),
    applyAdded(words, opts = {}) {
      const keys = legacy.applyAdded(words, opts)
      shown(opts.rootText || words?.[0]?.form || '', opts.status || 'new')
      return keys
    },
    suggestions: text => legacy.suggestions(text)
  }
}

export function localWords(owner, { from, suggest = null }) {
  const storageKey = `lle.words:${owner}:${from}`
  let list = createWordList({}, from)
  const save = () => storeSet({ [storageKey]: list.toJSON() })
  return {
    get list() { return list },
    async load() {
      list = createWordList((await storeGet(storageKey))[storageKey] || {}, from)
      return list
    },
    async setState(text, state) {
      const key = wordKey(text)
      if (!key) return
      applyState(list, key, state)
      await save()
    },
    async setMeaning(text, meaning) {
      const head = list.headOf(text)
      if (!head) return
      list.set(head, { meaning, lastUpdated: new Date().toISOString() })
      await save()
    },
    // A card added: its word is new (kept, as the learner's own word list).
    async applyAdded(words, options) {
      const changed = applyAddedWords(list, words, options)
      if (changed.length) await save()
      return changed
    },
    /** The learner's own entries (what they marked and wrote here). */
    ownEntries: () => list.toJSON(),
    /** Words moved elsewhere (the tables the lexicon's words are worked out from): off the list. */
    async forget(keys) {
      for (const key of keys || []) list.set(key, null)
      await save()
    },
    suggestions: (text, context) => (suggest ? suggest(text, context) : Promise.resolve([]))
  }
}

/**
 * Words with Kelma Review through KelmaConnect: the states of the learner's
 * cards (cardStates() → { key: state }, from their word field), under their own
 * marks and meanings kept in this browser.
 */
export function connectWords(owner, { from, suggest = null, cardStates = async () => ({}) }) {
  const local = localWords(owner, { from, suggest })
  let cards = {}
  let list = createWordList({}, from)
  const merge = () => {
    const raw = {}
    for (const [key, state] of Object.entries(cards)) raw[key] = { learnStatus: state, ankiState: state, cardId: 'connect' }
    for (const [key, entry] of Object.entries(local.list.toJSON())) {
      // A meaning alone keeps the card's state; a mark of the learner's own wins.
      raw[key] = entry?.learnStatus ? { ...entry } : { ...raw[key], ...entry, learnStatus: raw[key]?.learnStatus ?? entry?.learnStatus }
    }
    list = createWordList(raw, from)
  }
  return {
    get list() { return list },
    async load({ fresh = false } = {}) {
      await local.load()
      cards = await cardStates({ fresh }).catch(() => cards)
      merge()
      return list
    },
    async setState(text, state) {
      await local.setState(text, state)
      merge()
    },
    async setMeaning(text, meaning) {
      await local.setMeaning(text, meaning)
      merge()
    },
    // A card added: new at once, as its card is (its card's state follows when the cards are read again).
    applyAdded(words, { status = 'new', rootText = '' } = {}) {
      const keys = [...(words || []).map(word => wordKey(word?.form)), wordKey(rootText)].filter(Boolean)
      for (const key of keys) if (!cards[key]) cards[key] = status
      merge()
      return keys
    },
    ownEntries: () => local.ownEntries(),
    async forget(keys) {
      await local.forget(keys)
      merge()
    },
    suggestions: (text, context) => local.suggestions(text, context)
  }
}
