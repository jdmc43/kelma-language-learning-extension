import { storeGet, storeSet } from './store.js'
import { createWordList, wordKey } from './words.js'

// The learner's words in the language they study: their learning states and
// meanings. A Kelma account keeps them on kelma.tech (shared with Kelma's apps);
// a third-party sync account keeps them in this browser.

function applyState(list, key, state) {
  const parts = key.split(' ')
  const now = new Date().toISOString()
  if (state === null) {
    list.set(key, null)
    if (parts.length > 1) parts.forEach(part => list.set(part, null))
    return
  }
  const head = parts.length > 1 ? key : list.headOf(key)
  list.set(key, { learnStatus: state, lastUpdated: now, cardId: 'manual', formOf: head })
  // A phrase colours each of its words too.
  if (parts.length > 1) parts.forEach(part => list.set(part, { learnStatus: state, lastUpdated: now, cardId: 'manual', formOf: key }))
}

/**
 * A card was added: its word and the forms that came with it take its state at once
 * (kelma.tech's applyAddedWords), each pointing to the word (its lemma for the dots).
 * words: [{ form, description?, translation? }]; rootText: the card's word.
 */
export function applyAddedWords(list, words, { status = 'new', rootText = '', cardId = '' } = {}) {
  const now = new Date().toISOString()
  const root = wordKey(rootText)
  const id = String(cardId || 'upload')
  const changed = []
  for (const word of [...(words || []), ...(root ? [{ form: rootText }] : [])]) {
    const key = wordKey(word?.form)
    if (!key) continue
    list.set(key, {
      learnStatus: status, lastUpdated: now, cardId: id, formOf: root || key,
      ...(word?.description ? { description: word.description } : {}),
      ...(word?.translation && !list.entry(key)?.meaning ? { meaning: word.translation } : {})
    })
    changed.push(key)
  }
  return changed
}

export function kelmaWords(api, { from, to, videoSettings, extra = () => ({}) }) {
  let list = createWordList({}, from)
  return {
    get list() { return list },
    async load() {
      list = createWordList(await api.knownWords(from), from)
      return list
    },
    async setState(text, state) {
      const key = wordKey(text)
      if (!key) return
      const meaning = list.entry(list.headOf(key))?.meaning || ''
      applyState(list, key, state)
      const result = await api.setWordState(key, state, { from, to, videoSettings })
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
    },
    async setMeaning(text, meaning) {
      const head = list.headOf(text)
      if (!head) return
      list.set(head, { meaning, lastUpdated: new Date().toISOString() })
      await api.saveMeaning(head, meaning, { from, status: list.entry(head)?.learnStatus })
    },
    // (Kelma links them on its side: here they show at once.)
    applyAdded(words, options) { return applyAddedWords(list, words, options) },
    // (extra: the video's dialect and the deck, when there are.)
    suggestions: text => api.translations(text, { from, to, ...extra() })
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
    suggestions: (text, context) => local.suggestions(text, context)
  }
}
