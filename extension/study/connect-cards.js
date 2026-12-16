import {
  CARD_PARTS, CONNECT_DEFAULT_URL, KELMA_NOTE_MAPPING, KELMA_NOTE_TYPE, buildNote, cardSchedule, cleanMapping, createConnect, fieldWord,
  guessFields, kelmaNoteType, latestNote, normalizeConnectUrl, partHtml, wordQuery, wordStates
} from '../lib/anki-connect.js'
import { KELMA_NOTE_TYPE as KELMA_CARD_TYPE, kelmaNoteModel, kelmaNotes } from '../lib/kelma-note.js'
import { sitePattern } from '../lib/overlay-bridge.js'
import { storeGet, storeSet } from '../lib/store.js'
import { wordKey } from '../lib/words.js'

const api = globalThis.browser ?? globalThis.chrome
const $ = id => document.getElementById(id)
export const CONNECT_KEY = 'lle.connect'
export const CONNECT_ONLY = 'lle.connectOnly'
const WORDS_KEY = 'lle.connectWords'
const WORDS_FRESH_MS = 20 * 60 * 1000

/** The saved KelmaConnect settings, with defaults. */
export function connectConfig(raw) {
  const value = raw && typeof raw === 'object' ? raw : {}
  return {
    on: value.on === true,
    url: normalizeConnectUrl(value.url) || CONNECT_DEFAULT_URL,
    key: typeof value.key === 'string' ? value.key : '',
    model: typeof value.model === 'string' ? value.model : '',
    mappings: value.mappings && typeof value.mappings === 'object' ? value.mappings : {},
    tags: typeof value.tags === 'string' ? value.tags : 'kelma',
    noDuplicates: value.noDuplicates !== false,
    wordField: typeof value.wordField === 'string' ? value.wordField : '',
    wordDeck: typeof value.wordDeck === 'string' ? value.wordDeck : '',
    // 'kelma': Kelma's card (Front and Back, as Kelma adds it to KelmaSync); 'fields': your note type.
    format: value.format === 'fields' ? 'fields' : 'kelma'
  }
}
// Kelma's note type is KelmaSync's (Anki_Upload_API_Basic); made as "Kelma Basic" when it isn't there yet.
const KELMA_BASIC = 'Kelma Basic'
// Word colours from Kelma's own cards: the word on each (the first line of its Back; reverse cards left out).
const KELMA_WORDS = '__kelma__'
const NO_WORDS = '-'
const kelmaWordsQuery = decks => [`(note:"${KELMA_CARD_TYPE}" OR note:"${KELMA_BASIC}")`, '-tag:reverse', decks.length ? `(${decks.map(deck => `deck:"${deck.replace(/(["\\])/g, '\\$1')}"`).join(' OR ')})` : ''].filter(Boolean).join(' ')

/** Kelma may call this address: asked from the learner's click. */
export async function askConnectAccess(url) {
  const pattern = sitePattern(new URL(url).origin)
  if (await api.permissions.contains({ origins: [pattern] }).catch(() => false)) return true
  return api.permissions.request({ origins: [pattern] }).catch(() => false)
}

// Cards through KelmaConnect (Kelma Review on this computer) or AnkiConnect
// (Anki): the settings, the card to check before adding it, Update last
// card, and the word states of the learner's cards.
/** The scene as base64 files: a JPEG picture and the line's WAV audio. */
export function sceneMedia(captured) {
  const media = {}
  const picture = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+=*)$/.exec(String(captured?.image || ''))?.[1]
  if (picture) media.picture = { data: picture, ext: 'jpg' }
  if (captured?.audio && /^audio\/wav/.test(captured.audioMime || '')) media.audio = { data: captured.audio, ext: 'wav' }
  return media
}

export function createConnectCards({ getStudy, status, onWords, onChange }) {
  let config = connectConfig(null)
  let connectOnly = false
  let fieldNames = [] // the note type's
  let allFields = [] // every note type's (the word field may be in another)
  let models = []
  let decks = []
  let reachable = null // null: not tried; true; or the error
  let wordCache = null // { id, builtAt, states, cards, rows }
  let building = null
  let linkedCache = { at: 0, notes: '', rows: [] } // the cards of notes linked outside the word field's cards

  const client = () => createConnect({ url: config.url, key: config.key })
  const mapping = () => cleanMapping(config.mappings[config.model] || guessFields(fieldNames), fieldNames)
  const active = () => connectOnly || config.on
  const save = async patch => {
    config = connectConfig({ ...config, ...patch })
    await storeSet({ [CONNECT_KEY]: config })
  }
  const deckName = () => getStudy().deck || ''

  async function load() {
    const stored = await storeGet([CONNECT_KEY, CONNECT_ONLY, WORDS_KEY])
    config = connectConfig(stored[CONNECT_KEY])
    connectOnly = stored[CONNECT_ONLY] === true
    wordCache = stored[WORDS_KEY] || null
    renderSettings()
  }

  // Kelma's note type in the learner's collection: KelmaSync's, else the one made here.
  async function kelmaModel(connect) {
    const names = await connect.modelNames()
    if (names.includes(KELMA_CARD_TYPE)) return KELMA_CARD_TYPE
    if (!names.includes(KELMA_BASIC)) await connect.createModel(kelmaNoteModel(KELMA_BASIC))
    return KELMA_BASIC
  }

  // ---- Talking to it ----
  async function refreshModel() {
    if (!config.model) { fieldNames = []; return }
    fieldNames = await client().modelFieldNames(config.model).catch(() => [])
  }
  /** Reaches KelmaConnect or AnkiConnect: note types and decks; asks the app to let the extension in when it must. */
  async function check({ ask = false } = {}) {
    const connect = client()
    try {
      if (ask) await connect.requestPermission()
      ;[models, decks] = await Promise.all([connect.modelNames(), connect.deckNames()])
      models = [...new Set(models)]
      if (!config.model || !models.includes(config.model)) {
        const preferred = models.includes(KELMA_NOTE_TYPE) ? KELMA_NOTE_TYPE : models.find(name => /sentence|mining|kelma/i.test(name)) || models.find(name => /^basic$/i.test(name)) || models[0] || ''
        await save({ model: preferred })
      }
      await refreshModel()
      allFields = [...new Set(Object.values(await connect.allFieldNames(models).catch(() => ({}))).flat())].sort((a, b) => a.localeCompare(b))
      reachable = true
    } catch (err) {
      reachable = err
      if (err.code === 'permission' && !ask) return check({ ask: true })
    }
    renderSettings()
    return reachable === true
  }

  // ---- The word states of the learner's cards ----
  // The field the word is in: chosen, else (Kelma's cards) the word on Kelma's cards; none when chosen so.
  const wordField = () => (config.wordField === NO_WORDS ? '' : config.wordField || (config.format === 'kelma' ? KELMA_WORDS : ''))
  const wordsId = () => `${config.url}|${wordField()}|${config.wordDeck}`
  async function rebuildWords() {
    if (!wordField()) return null
    if (building) return building
    building = (async () => {
      $('connect-words-status').textContent = 'Reading your cards…'
      try {
        const connect = client()
        const decks = config.wordDeck ? [config.wordDeck] : []
        const kelmaCards = wordField() === KELMA_WORDS
        const ids = await connect.findCards(kelmaCards ? kelmaWordsQuery(decks) : wordQuery([wordField()], decks))
        const cards = await connect.cardsInfo(ids)
        const field = kelmaCards ? 'Back' : wordField()
        const states = wordStates(cards, { fields: [field] })
        // Each card's schedule and its field's word too (the words worked out with the lexicon).
        const rows = cards.map(card => ({ ...cardSchedule(card), word: fieldWord(card, field) }))
        wordCache = { id: wordsId(), builtAt: Date.now(), states, cards: ids.length, rows }
        await storeSet({ [WORDS_KEY]: wordCache })
        onWords()
        return wordCache
      } finally {
        building = null
        renderWordsStatus()
      }
    })()
    return building
  }
  /** { key: state } from the cards, read again when old (or never read). */
  async function cardWordStates({ fresh = false } = {}) {
    if (!active() || !wordField()) return {}
    const stale = !wordCache || wordCache.id !== wordsId() || Date.now() - wordCache.builtAt > WORDS_FRESH_MS
    if (fresh || stale) await rebuildWords().catch(err => { $('connect-words-status').textContent = err.message })
    return wordCache?.id === wordsId() ? wordCache.states : {}
  }
  /**
   * The cards for the words worked out with the lexicon: the word field's cards (each with its
   * word) and the cards of other notes the learner's words link to (a card added from here).
   */
  async function modelCards({ notes = [], fresh = false } = {}) {
    if (!active()) return { cards: [], fieldWords: [] }
    if (wordField()) await cardWordStates({ fresh })
    const rows = wordCache?.id === wordsId() ? wordCache.rows || [] : []
    const known = new Set(rows.map(row => row.note))
    const missing = [...new Set(notes)].filter(note => /^\d+$/.test(note) && !known.has(note)).sort()
    let linked = []
    if (missing.length) {
      const wanted = missing.join(',')
      if (fresh || linkedCache.notes !== wanted || Date.now() - linkedCache.at > 60_000) {
        const connect = client()
        const cards = await connect.cardsInfo(await connect.findCards(`nid:${wanted}`)).catch(() => null)
        if (cards) linkedCache = { at: Date.now(), notes: wanted, rows: cards.map(cardSchedule) }
      }
      linked = linkedCache.rows
    }
    return {
      cards: [...rows.map(({ word, ...row }) => row), ...linked],
      fieldWords: rows.filter(row => row.word).map(row => ({ word: row.word, note: row.note }))
    }
  }

  function renderWordsStatus() {
    const box = $('connect-words-status')
    if (!wordField()) { box.textContent = 'Choose the field that holds the word.'; return }
    if (wordCache?.id !== wordsId()) { box.textContent = 'Not read yet.'; return }
    const count = Object.keys(wordCache.states).length
    box.textContent = `${count.toLocaleString()} word${count === 1 ? '' : 's'} from ${wordCache.cards.toLocaleString()} card${wordCache.cards === 1 ? '' : 's'} · ${new Date(wordCache.builtAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
  }

  // ---- Settings ----
  function renderSettings() {
    // Which one cards go through (Settings → Card connection); KelmaSync once signed in to it.
    for (const radio of document.querySelectorAll('input[name="card-destination"]')) {
      radio.checked = (radio.value === 'connect') === active()
      radio.disabled = radio.value === 'sync' && connectOnly
    }
    $('connect-settings').hidden = !active()
    $('connect-address-summary').textContent = (() => { try { return new URL(config.url).host } catch { return config.url } })()
    if (document.activeElement !== $('connect-url')) $('connect-url').value = config.url
    if (document.activeElement !== $('connect-key')) $('connect-key').value = config.key
    const state = $('connect-status')
    state.dataset.state = reachable === true ? 'unlocked' : reachable ? 'locked' : 'none'
    state.querySelector('span').textContent = reachable === true ? `Connected · ${models.length} note type${models.length === 1 ? '' : 's'}, ${decks.length} deck${decks.length === 1 ? '' : 's'}`
      : reachable ? reachable.message : 'Not connected yet.'
    $('connect-check').textContent = reachable === true ? 'Check again' : 'Connect'
    for (const radio of document.querySelectorAll('input[name="connect-format"]')) radio.checked = radio.value === config.format
    $('connect-format').hidden = reachable !== true
    $('connect-model-settings').hidden = reachable !== true || config.format !== 'fields'
    const select = $('connect-model')
    select.replaceChildren(...models.map(name => new Option(name, name, false, name === config.model)))
    $('connect-make-model').hidden = models.includes(KELMA_NOTE_TYPE)
    const current = mapping()
    const placed = CARD_PARTS.filter(([part]) => current[part]).length
    $('connect-fields').hidden = reachable !== true || config.format !== 'fields'
    $('connect-mapping-summary').textContent = `${placed} of ${CARD_PARTS.length} parts placed`
    const box = $('connect-mapping')
    box.replaceChildren()
    for (const [part, label] of CARD_PARTS) {
      const row = document.createElement('label')
      row.className = 'mapping-row'
      const name = document.createElement('span')
      name.textContent = label
      const choose = document.createElement('select')
      choose.dataset.part = part
      choose.append(new Option('—', ''), ...fieldNames.map(field => new Option(field, field, false, current[part] === field)))
      row.append(name, choose)
      box.append(row)
    }
    if (document.activeElement !== $('connect-tags')) $('connect-tags').value = config.tags
    $('connect-no-duplicates').checked = config.noDuplicates
    $('connect-extras-summary').textContent = [config.tags || 'No tags', config.noDuplicates ? 'no duplicates' : 'duplicates allowed'].join(' · ')
    $('connect-colours').hidden = reachable !== true
    const field = wordField()
    $('connect-colours-summary').textContent = field === KELMA_WORDS ? 'From Kelma’s cards' : field ? `From ${field}` : 'Off'
    const wordFields = [...new Set([...fieldNames, ...allFields, ...(field && field !== KELMA_WORDS ? [field] : [])])]
    $('connect-word-field').replaceChildren(
      new Option('The word on Kelma’s cards', KELMA_WORDS, false, field === KELMA_WORDS),
      new Option('None (only your own marks)', NO_WORDS, false, !field),
      ...wordFields.map(name => new Option(name, name, false, name === field))
    )
    $('connect-word-deck').replaceChildren(new Option('All decks', ''), ...decks.map(deck => new Option(deck, deck, false, deck === config.wordDeck)))
    renderWordsStatus()
  }

  const error = message => { $('connect-error').textContent = message || ''; $('connect-error').hidden = !message }
  async function guarded(work) {
    error('')
    try { await work() } catch (err) { error(err.message || 'That didn’t work.') }
    renderSettings()
  }

  for (const radio of document.querySelectorAll('input[name="card-destination"]')) {
    radio.addEventListener('change', () => { if (radio.checked) void setOn(radio.value === 'connect') })
  }
  /** Cards go to Kelma Review or Anki on this computer (on), or to KelmaSync. */
  function setOn(on) {
    if (!on && connectOnly) { renderSettings(); return Promise.resolve() }
    return guarded(async () => {
      if (on && !(await askConnectAccess(config.url))) throw new Error('Kelma needs your permission to reach Kelma Review or Anki on this computer.')
      await save({ on })
      if (on) await check()
      onChange()
    })
  }
  $('connect-check').addEventListener('click', () => void guarded(async () => {
    const url = normalizeConnectUrl($('connect-url').value) || CONNECT_DEFAULT_URL
    if (!(await askConnectAccess(url))) throw new Error('Kelma needs your permission to reach that address.')
    await save({ url, key: $('connect-key').value.trim() })
    $('connect-status').querySelector('span').textContent = 'Connecting… if Kelma Review or Anki asks whether to let this extension in, choose Allow.'
    await check()
    onChange()
  }))
  for (const radio of document.querySelectorAll('input[name="connect-format"]')) {
    radio.addEventListener('change', () => { if (radio.checked) void guarded(async () => { await save({ format: radio.value }); onChange() }) })
  }
  $('connect-model').addEventListener('change', event => void guarded(async () => {
    await save({ model: event.target.value })
    await refreshModel()
    onChange()
  }))
  $('connect-make-model').addEventListener('click', () => void guarded(async () => {
    await client().createModel(kelmaNoteType())
    models = [...models, KELMA_NOTE_TYPE]
    await save({ model: KELMA_NOTE_TYPE, mappings: { ...config.mappings, [KELMA_NOTE_TYPE]: { ...KELMA_NOTE_MAPPING } }, wordField: config.wordField || 'Word' })
    await refreshModel()
    onChange()
  }))
  $('connect-mapping').addEventListener('change', event => {
    const part = event.target.dataset?.part
    if (!part) return
    const next = { ...mapping() }
    if (event.target.value) next[part] = event.target.value; else delete next[part]
    void guarded(async () => { await save({ mappings: { ...config.mappings, [config.model]: next } }) })
  })
  $('connect-tags').addEventListener('change', event => void save({ tags: event.target.value.trim() }))
  $('connect-no-duplicates').addEventListener('change', event => void save({ noDuplicates: event.target.checked }))
  $('connect-word-field').addEventListener('change', event => void guarded(async () => { await save({ wordField: event.target.value }); await rebuildWords() }))
  $('connect-word-deck').addEventListener('change', event => void guarded(async () => { await save({ wordDeck: event.target.value }); await rebuildWords() }))
  $('connect-words-rebuild').addEventListener('click', () => void guarded(() => rebuildWords()))

  // Update last card: the line, its translation, picture and audio, source and link
  // go on the card added last in the deck (the word and meaning stay as they are).
  const UPDATED_PARTS = ['sentence', 'translation', 'source', 'url']
  async function updateLast(values, media) {
    const connect = client()
    const deck = deckName()
    if (!deck) throw new Error('Choose a deck at the top first.')
    const ids = await connect.findNotes(`deck:"${deck.replace(/"/g, '\\"')}" added:2`)
    const last = latestNote(await connect.notesInfo(ids.slice(-400)))
    if (!last) throw new Error(`No card was added to ${deck} today or yesterday.`)
    const current = cleanMapping(config.mappings[last.modelName] || (last.modelName === config.model ? mapping() : guessFields(Object.keys(last.fields || {}))), Object.keys(last.fields || {}))
    const parts = {} // field -> html, in order
    const add = (field, html, separator = '<br>') => { if (field && html) parts[field] = parts[field] ? `${parts[field]}${separator}${html}` : html }
    for (const part of UPDATED_PARTS) add(current[part], partHtml(part, values[part], { word: values.word }))
    const stem = `kelma-${Date.now().toString(36)}`
    for (const kind of ['picture', 'audio']) {
      const file = media[kind]
      if (!file || !current[kind]) continue
      const filename = await connect.storeMediaFile(`${stem}.${file.ext}`, file.data)
      add(current[kind], kind === 'picture' ? `<img src="${filename}">` : `[sound:${filename}]`, '')
    }
    // A field that also holds the word or meaning (Basic's back) keeps them: the line goes after.
    const kept = new Set(['word', 'meaning', 'reading', 'notes'].map(part => current[part]).filter(Boolean))
    const fields = {}
    for (const [field, html] of Object.entries(parts)) {
      const existing = String(last.fields?.[field]?.value || '')
      fields[field] = kept.has(field) && existing ? `${existing}<br>${html}` : html
    }
    if (!Object.keys(fields).length) throw new Error(`The card added last (${last.modelName}) has no field for the line, picture or audio.`)
    await connect.updateNoteFields(last.noteId, fields)
    const word = Object.values(last.fields || {})[0]?.value || ''
    return { word: word.replace(/<[^>]*>/g, '').slice(0, 60) }
  }

  return {
    load,
    active,
    get connectOnly() { return connectOnly },
    /** Whether KelmaConnect or AnkiConnect answered (true), not yet (null), or the error. */
    reachable: () => reachable,
    setOn,
    get config() { return config },
    check,
    renderSettings,
    cardWordStates,
    modelCards,
    /** Kelma Review's own words through KelmaConnect 1.1 (null: an older one, or Anki). */
    async kelmaWords() {
      if (!active()) return null
      const connect = client()
      try {
        await connect.invoke('kelmaWordLanguages')
      } catch {
        return null
      }
      return {
        data: language => connect.invoke('kelmaWords', { language }, { wait: 60_000 }),
        operations: operations => connect.invoke('kelmaWordOperations', { operations }, { wait: 60_000 })
      }
    },
    decks: async () => {
      decks = await client().deckNames()
      return decks
    },
    createDeck: name => client().createDeck(name),
    /** The card reviewed, added: its note's id. */
    async addNow(values, captured, media = sceneMedia(captured)) {
      if (!deckName()) throw new Error('Choose a deck at the top first.')
      if (!config.model) throw new Error('Choose a note type in Settings → Card connection.')
      const id = await client().addNote(buildNote({
        deck: deckName(), model: config.model, mapping: mapping(), values, media,
        tags: config.tags.split(/[\s,]+/), allowDuplicate: !config.noDuplicates
      }))
      linkedCache = { ...linkedCache, at: 0 }
      const key = wordKey(values.word || '')
      if (key && wordCache?.states && !wordCache.states[key]) { wordCache.states[key] = 'new'; onWords() }
      return id
    },
    /**
     * Kelma's card, as Kelma adds it: its note (and the reverse card when the deck is
     * studied both ways) in Kelma's note type, with its files. { noteId, noteIds, cardId }.
     */
    async addKelmaCard(card, files, { bothSides = true } = {}) {
      const deck = deckName()
      if (!deck) throw new Error('Choose a deck at the top first.')
      const connect = client()
      const model = await kelmaModel(connect)
      const notes = kelmaNotes(card, files, { bothSides })
      for (const file of notes.front.mediaFiles) await connect.storeMediaFile(file.filename, file.dataBase64)
      const tags = [...new Set(config.tags.split(/[\s,]+/).map(tag => tag.trim()).filter(Boolean))]
      const noteIds = []
      for (const note of [notes.front, notes.reverse].filter(Boolean)) {
        noteIds.push(await connect.addNote({
          deckName: deck, modelName: model, fields: { Front: note.front, Back: note.back }, tags: note.reverse ? [...tags, 'reverse'] : tags,
          options: { allowDuplicate: !config.noDuplicates, duplicateScope: 'deck', duplicateScopeOptions: { deckName: deck, checkChildren: false } }
        }))
      }
      const [cardId] = await connect.findCards(`nid:${noteIds[0]}`).catch(() => [])
      linkedCache = { ...linkedCache, at: 0 }
      const key = wordKey(card.non_english_word || '')
      if (key && wordCache?.states && !wordCache.states[key]) { wordCache.states[key] = 'new'; onWords() }
      return { noteId: noteIds[0], noteIds, cardId: cardId ?? null }
    },
    /** Kelma's card on the app's own Add screen (its files stored first). */
    async openKelmaAddScreen(card, files) {
      const connect = client()
      const model = await kelmaModel(connect)
      const { front } = kelmaNotes(card, files, { bothSides: false })
      for (const file of front.mediaFiles) await connect.storeMediaFile(file.filename, file.dataBase64)
      await connect.guiAddCards({ deckName: deckName(), modelName: model, fields: { Front: front.front, Back: front.back }, tags: config.tags.split(/[\s,]+/).filter(Boolean) })
    },
    cardsOf: noteId => client().findCards(`nid:${noteId}`),
    /** 'kelma' (Kelma's card) or 'fields' (your note type). */
    format: () => config.format,
    open: id => client().guiBrowse(`nid:${id}`),
    remove: id => client().deleteNotes([id]),
    /** Ctrl Shift U: the line and its scene on the card added last (no checking). */
    updateLast: (values, captured) => updateLast(values, sceneMedia(captured)),
    /** Kelma Review's (or Anki's) own Add screen, with the card filled in. */
    async openAddScreen(values, captured) {
      const { audio, picture, ...rest } = buildNote({
        deck: deckName(), model: config.model, mapping: mapping(), values, media: sceneMedia(captured), tags: config.tags.split(/[\s,]+/), allowDuplicate: true
      })
      await client().guiAddCards({ ...rest, ...(audio ? { audio } : {}), ...(picture ? { picture } : {}) })
    },
    /** Whether cards can be added: Kelma's card, or a note type with the line or word placed. */
    ready: () => config.format === 'kelma' || Boolean(config.model && (mapping().sentence || mapping().word))
  }
}
