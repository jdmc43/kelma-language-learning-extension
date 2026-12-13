import {
  CARD_PARTS, CONNECT_DEFAULT_URL, KELMA_NOTE_MAPPING, KELMA_NOTE_TYPE, buildNote, cleanMapping, createConnect, guessFields,
  kelmaNoteType, latestNote, normalizeConnectUrl, partHtml, wordQuery, wordStates
} from '../lib/anki-connect.js'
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
    wordDeck: typeof value.wordDeck === 'string' ? value.wordDeck : ''
  }
}

/** Kelma may call this address: asked from the learner's click. */
export async function askConnectAccess(url) {
  const pattern = sitePattern(new URL(url).origin)
  if (await api.permissions.contains({ origins: [pattern] }).catch(() => false)) return true
  return api.permissions.request({ origins: [pattern] }).catch(() => false)
}

// Cards through KelmaConnect (Kelma Review on this computer) or AnkiConnect
// (Anki): the settings, the card to check before adding it, Update last
// card, and the word states of the learner's cards.
export function createConnectCards({ getStudy, status, onWords, onChange }) {
  let config = connectConfig(null)
  let connectOnly = false
  let fieldNames = [] // the note type's
  let allFields = [] // every note type's (the word field may be in another)
  let models = []
  let decks = []
  let draft = null // { values, media, cue } on the card being checked
  let reachable = null // null: not tried; true; or the error
  let wordCache = null // { id, builtAt, states, cards }
  let building = null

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
    renderCard()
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
  const wordsId = () => `${config.url}|${config.wordField}|${config.wordDeck}`
  async function rebuildWords() {
    if (!config.wordField) return null
    if (building) return building
    building = (async () => {
      $('connect-words-status').textContent = 'Reading your cards…'
      try {
        const connect = client()
        const ids = await connect.findCards(wordQuery([config.wordField], config.wordDeck ? [config.wordDeck] : []))
        const cards = await connect.cardsInfo(ids)
        const states = wordStates(cards, { fields: [config.wordField] })
        wordCache = { id: wordsId(), builtAt: Date.now(), states, cards: ids.length }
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
    if (!active() || !config.wordField) return {}
    const stale = !wordCache || wordCache.id !== wordsId() || Date.now() - wordCache.builtAt > WORDS_FRESH_MS
    if (fresh || stale) await rebuildWords().catch(err => { $('connect-words-status').textContent = err.message })
    return wordCache?.id === wordsId() ? wordCache.states : {}
  }
  function renderWordsStatus() {
    const box = $('connect-words-status')
    if (!config.wordField) { box.textContent = 'Choose the field that holds the word.'; return }
    if (wordCache?.id !== wordsId()) { box.textContent = 'Not read yet.'; return }
    const count = Object.keys(wordCache.states).length
    box.textContent = `${count.toLocaleString()} word${count === 1 ? '' : 's'} from ${wordCache.cards.toLocaleString()} card${wordCache.cards === 1 ? '' : 's'} · ${new Date(wordCache.builtAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
  }

  // ---- Settings ----
  function renderSettings() {
    $('connect-toggle-row').hidden = connectOnly
    $('connect-on').checked = config.on
    $('connect-settings').hidden = !active()
    if (document.activeElement !== $('connect-url')) $('connect-url').value = config.url
    if (document.activeElement !== $('connect-key')) $('connect-key').value = config.key
    const state = $('connect-status')
    state.dataset.state = reachable === true ? 'unlocked' : reachable ? 'locked' : 'none'
    state.querySelector('span').textContent = reachable === true ? `Connected · ${models.length} note type${models.length === 1 ? '' : 's'}, ${decks.length} deck${decks.length === 1 ? '' : 's'}`
      : reachable ? reachable.message : 'Not connected yet.'
    $('connect-check').textContent = reachable === true ? 'Check again' : 'Connect'
    $('connect-model-settings').hidden = reachable !== true
    const select = $('connect-model')
    select.replaceChildren(...models.map(name => new Option(name, name, false, name === config.model)))
    $('connect-make-model').hidden = models.includes(KELMA_NOTE_TYPE)
    const current = mapping()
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
    const wordFields = [...new Set([...fieldNames, ...allFields, ...(config.wordField ? [config.wordField] : [])])]
    $('connect-word-field').replaceChildren(new Option('None (only your own marks)', ''), ...wordFields.map(field => new Option(field, field, false, field === config.wordField)))
    $('connect-word-deck').replaceChildren(new Option('All decks', ''), ...decks.map(deck => new Option(deck, deck, false, deck === config.wordDeck)))
    renderWordsStatus()
  }

  const error = message => { $('connect-error').textContent = message || ''; $('connect-error').hidden = !message }
  async function guarded(work) {
    error('')
    try { await work() } catch (err) { error(err.message || 'That didn’t work.') }
    renderSettings()
  }

  $('connect-on').addEventListener('change', event => void guarded(async () => {
    const on = event.target.checked
    if (on && !(await askConnectAccess(config.url))) { event.target.checked = false; throw new Error('Kelma needs your permission to reach Kelma Review or Anki on this computer.') }
    await save({ on })
    if (on) await check()
    onChange()
  }))
  $('connect-check').addEventListener('click', () => void guarded(async () => {
    const url = normalizeConnectUrl($('connect-url').value) || CONNECT_DEFAULT_URL
    if (!(await askConnectAccess(url))) throw new Error('Kelma needs your permission to reach that address.')
    await save({ url, key: $('connect-key').value.trim() })
    $('connect-status').querySelector('span').textContent = 'Connecting… if Kelma Review or Anki asks whether to let this extension in, choose Allow.'
    await check()
    onChange()
  }))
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
    void guarded(async () => { await save({ mappings: { ...config.mappings, [config.model]: next } }); renderCard() })
  })
  $('connect-tags').addEventListener('change', event => void save({ tags: event.target.value.trim() }))
  $('connect-no-duplicates').addEventListener('change', event => void save({ noDuplicates: event.target.checked }))
  $('connect-word-field').addEventListener('change', event => void guarded(async () => { await save({ wordField: event.target.value }); await rebuildWords() }))
  $('connect-word-deck').addEventListener('change', event => void guarded(async () => { await save({ wordDeck: event.target.value }); await rebuildWords() }))
  $('connect-words-rebuild').addEventListener('click', () => void guarded(() => rebuildWords()))

  // ---- The card being checked ----
  const cardError = message => { $('connect-card-error').textContent = message || ''; $('connect-card-error').hidden = !message }
  function renderCard() {
    const on = active()
    $('connect-card').hidden = !on || !draft
    $('connect-empty').hidden = !on || Boolean(draft)
    if (!on || !draft) return
    const current = mapping()
    $('connect-card-target').textContent = `${deckName() || 'Choose a deck at the top'} · ${config.model || 'no note type'}`
    $('connect-add').textContent = `Add to ${deckName() || 'your deck'}`
    const box = $('connect-card-fields')
    box.replaceChildren()
    for (const [part, label] of CARD_PARTS) {
      if (part === 'picture' || part === 'audio') continue
      const field = current[part]
      if (!field && !draft.values[part]) continue
      const wrap = document.createElement('label')
      wrap.className = 'field'
      // The note type's field, and what Kelma puts in it when the names differ.
      const name = document.createElement('span')
      name.className = 'label'
      name.textContent = field || label
      if (!field || field.toLocaleLowerCase() !== label.toLocaleLowerCase()) {
        const hint = document.createElement('span')
        hint.className = 'fine'
        hint.textContent = field ? ` · ${label.toLocaleLowerCase()}` : ' · not on this note type'
        name.append(hint)
      }
      const input = document.createElement('textarea')
      input.rows = part === 'sentence' || part === 'notes' || part === 'meaning' ? 2 : 1
      input.dir = part === 'url' ? 'ltr' : 'auto'
      input.maxLength = 4000
      input.dataset.part = part
      input.value = draft.values[part] || ''
      input.disabled = !field
      input.addEventListener('input', () => { draft.values[part] = input.value })
      wrap.append(name, input)
      box.append(wrap)
    }
    const media = $('connect-card-media')
    media.replaceChildren()
    if (draft.taking) {
      const note = document.createElement('p')
      note.className = 'fine'
      note.textContent = 'Taking the scene from the video…'
      media.append(note)
    }
    if (draft.media.picture) {
      const img = document.createElement('img')
      img.src = `data:image/jpeg;base64,${draft.media.picture.data}`
      img.alt = 'The scene'
      img.className = current.picture ? '' : 'unused'
      img.title = current.picture ? `Picture → ${current.picture}` : 'No field for the picture'
      media.append(img)
    }
    if (draft.media.audio) {
      const audio = document.createElement('audio')
      audio.controls = true
      audio.preload = 'none'
      audio.src = `data:audio/${draft.media.audio.ext === 'wav' ? 'wav' : draft.media.audio.ext};base64,${draft.media.audio.data}`
      audio.title = current.audio ? `Audio → ${current.audio}` : 'No field for the audio'
      media.append(audio)
    }
    if (draft.media.picture || draft.media.audio) {
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.className = 'link small'
      remove.textContent = 'Remove the scene'
      remove.addEventListener('click', () => { draft.media = {}; renderCard() })
      media.append(remove)
    }
  }

  /** The scene as base64 files: a JPEG picture and the line's WAV audio. */
  function sceneMedia(captured) {
    const media = {}
    const picture = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+=*)$/.exec(String(captured?.image || ''))?.[1]
    if (picture) media.picture = { data: picture, ext: 'jpg' }
    if (captured?.audio && /^audio\/wav/.test(captured.audioMime || '')) media.audio = { data: captured.audio, ext: 'wav' }
    return media
  }

  const note = ({ allowDuplicate = !config.noDuplicates } = {}) => buildNote({
    deck: deckName(), model: config.model, mapping: mapping(), values: draft.values, media: draft.media,
    tags: config.tags.split(/[\s,]+/), allowDuplicate
  })

  async function busy(work) {
    cardError('')
    const buttons = ['connect-add', 'connect-update', 'connect-open'].map($)
    buttons.forEach(button => { button.disabled = true })
    try { await work() } catch (err) {
      cardError(/duplicate/i.test(err.message) ? 'That card is already in the deck (its first field matches). Turn off Refuse duplicates in Settings to add it anyway.' : err.message || 'The card couldn’t be added.')
    } finally {
      buttons.forEach(button => { button.disabled = false })
    }
  }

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

  $('connect-card').addEventListener('submit', event => {
    event.preventDefault()
    if (!draft) return
    void busy(async () => {
      if (!deckName()) throw new Error('Choose a deck at the top first.')
      // The scene first, when it's still being taken.
      if (draft.taking) { $('connect-card-status').textContent = 'Waiting for the scene…'; await draft.scene; $('connect-card-status').textContent = '' }
      if (!draft) return
      await client().addNote(note())
      const word = draft.values.word || draft.values.sentence
      // Its word is a card now: coloured as new until the cards are read again.
      const key = wordKey(draft.values.word || '')
      if (key && wordCache?.states && !wordCache.states[key]) { wordCache.states[key] = 'new'; onWords() }
      draft = null
      renderCard()
      status(`Added to ${deckName()}${word ? `: “${String(word).slice(0, 40)}”` : ''}.`)
    })
  })
  $('connect-update').addEventListener('click', () => {
    if (!draft) return
    void busy(async () => {
      if (draft.taking) await draft.scene
      const { word } = await updateLast(draft.values, draft.media)
      draft = null
      renderCard()
      status(`The card added last${word ? ` (“${word}”)` : ''} has this line now.`)
    })
  })
  $('connect-open').addEventListener('click', () => {
    if (!draft) return
    void busy(async () => {
      const { audio, picture, ...rest } = note({ allowDuplicate: true })
      await client().guiAddCards({ ...rest, ...(audio ? { audio } : {}), ...(picture ? { picture } : {}) })
      status('The Add screen has the card: finish it there.')
    })
  })
  $('connect-discard').addEventListener('click', () => { draft = null; renderCard() })

  return {
    load,
    active,
    get connectOnly() { return connectOnly },
    get config() { return config },
    check,
    renderSettings,
    cardWordStates,
    decks: async () => {
      decks = await client().deckNames()
      return decks
    },
    createDeck: name => client().createDeck(name),
    /**
     * The card to check: { values: { word, sentence, … } }, shown at once; its
     * scene (a promise of what the overlay captured) joins it when it's taken.
     */
    fill({ values, scene = null }) {
      const mine = { values: { ...values }, media: {}, taking: Boolean(scene) }
      draft = mine
      cardError('')
      $('connect-card-status').textContent = mapping().sentence || mapping().word ? '' : 'Choose a note type and its fields in Settings → Cards.'
      renderCard()
      mine.scene = Promise.resolve(scene).then(captured => {
        if (draft !== mine) return captured
        mine.media = sceneMedia(captured)
        mine.taking = false
        renderCard()
        return captured
      }, () => { mine.taking = false; if (draft === mine) renderCard() })
      return mine.scene
    },
    /** A card added at once (no checking): its note's id. */
    async addNow(values, captured) {
      if (!deckName()) throw new Error('Choose a deck at the top first.')
      if (!config.model) throw new Error('Choose a note type in Settings → Cards.')
      const id = await client().addNote(buildNote({
        deck: deckName(), model: config.model, mapping: mapping(), values, media: sceneMedia(captured),
        tags: config.tags.split(/[\s,]+/), allowDuplicate: !config.noDuplicates
      }))
      const key = wordKey(values.word || '')
      if (key && wordCache?.states && !wordCache.states[key]) { wordCache.states[key] = 'new'; onWords() }
      return id
    },
    open: id => client().guiBrowse(`nid:${id}`),
    remove: id => client().deleteNotes([id]),
    /** Ctrl Shift U: the line and its scene on the card added last (no checking). */
    updateLast: (values, captured) => updateLast(values, sceneMedia(captured)),
    render: renderCard
  }
}
