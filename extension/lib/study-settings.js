import { storeGet, storeSet } from './store.js'

// What the learner studies: the deck new cards go to and its languages. A Kelma
// account shares these with kelma.tech and the Immersion app (per deck); a
// third-party sync account keeps them in this browser.

export function deckLanguages(raw) {
  const rows = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? Object.entries(raw).map(([deck, value]) => ({ deck, ...value })) : []
  const byDeck = {}
  for (const row of rows) {
    const deck = String(row?.deck || row?.deckName || '').trim()
    const from = String(row?.fromLanguage || row?.translateFrom || '').trim()
    const to = String(row?.toLanguage || row?.translateTo || '').trim()
    if (!deck || (!from && !to)) continue
    const at = Date.parse(row?.updatedAt || '') || 0
    if (!byDeck[deck] || at >= byDeck[deck].at) byDeck[deck] = { from, to, at, fromDialect: String(row?.fromDialect || '') }
  }
  return byDeck
}

export async function loadKelmaStudy(api) {
  const [videoSettings, decks] = await Promise.all([api.videoSettings(), api.decks().catch(() => [])])
  const languages = deckLanguages(videoSettings?.deckLanguageOptions)
  const preferred = String(videoSettings?.preferredDeck || '')
  const deck = decks.includes(preferred) ? preferred : (preferred || decks[0] || '')
  const saved = languages[deck]
  return {
    deck,
    decks,
    from: saved?.from || String(videoSettings?.preferredFromLanguage || ''),
    to: saved?.to || String(videoSettings?.preferredToLanguage || ''),
    languages,
    videoSettings: videoSettings || {}
  }
}

// The whole settings object goes back (the endpoint replaces it).
export async function saveKelmaStudy(api, study) {
  const options = deckLanguages(study.videoSettings?.deckLanguageOptions)
  if (study.deck && study.from && study.to) {
    options[study.deck] = { ...options[study.deck], from: study.from, to: study.to }
  }
  // Each deck's dialect (kelma.tech's fromDialect), as chosen here; a changed one is the newest.
  const changed = new Set()
  for (const [deck, value] of Object.entries(study.languages || {})) {
    if (!options[deck] || typeof value?.fromDialect !== 'string' || value.fromDialect === (options[deck].fromDialect || '')) continue
    options[deck] = { ...options[deck], fromDialect: value.fromDialect }
    changed.add(deck)
  }
  const next = {
    ...study.videoSettings,
    preferredDeck: study.deck,
    deckLanguageOptions: Object.entries(options).map(([deck, value]) => ({
      deck, fromLanguage: value.from, toLanguage: value.to, fromDialect: value.fromDialect || '',
      updatedAt: deck === study.deck || changed.has(deck) ? new Date().toISOString() : new Date(value.at || Date.now()).toISOString()
    }))
  }
  await api.saveVideoSettings(next)
  return next
}

export async function loadLocalStudy(owner) {
  const key = `lle.study:${owner}`
  const saved = (await storeGet(key))[key] || {}
  return {
    deck: String(saved.deck || 'Kelma Subtitles'),
    decks: Array.isArray(saved.decks) ? saved.decks : [],
    from: String(saved.from || ''),
    to: String(saved.to || 'English'),
    languages: saved.languages || {},
    videoSettings: {}
  }
}

export async function saveLocalStudy(owner, study) {
  const decks = [...new Set([study.deck, ...(study.decks || [])].filter(Boolean))].slice(0, 30)
  const languages = { ...study.languages, ...(study.deck ? { [study.deck]: { from: study.from, to: study.to } } : {}) }
  await storeSet({ [`lle.study:${owner}`]: { deck: study.deck, decks, from: study.from, to: study.to, languages } })
}
