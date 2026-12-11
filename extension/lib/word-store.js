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
    suggestions: (text, context) => (suggest ? suggest(text, context) : Promise.resolve([]))
  }
}
