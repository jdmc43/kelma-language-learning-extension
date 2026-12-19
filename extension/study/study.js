import { createKelmaApi } from '../lib/kelma-api.js'
import { librarySourceKey } from '../lib/kelma-library.js'
import { LANGUAGES, browserLanguage, detectTextLanguage, dialectsOf, languageCode, languageName } from '../lib/languages.js'
import { alignTranslations, createLineTranslator } from '../lib/line-translations.js'
import { createLiveEngine, liveQuality, whisperLanguage } from '../lib/live-subtitles.js'
import { SiteAccessError, createOverlayBridge, hasSiteAccess, isPlayerPage, requestAllSites, requestSiteAccess, videoFrame } from '../lib/overlay-bridge.js'
import { newLemmaKeys } from '../lib/new-lemma-keys.js'
import { fetchYouTubeCaptions, pageSource, pdfAddress, pickPageTrack, playerSource, readPageSubtitles, readStreamingTracks, readYouTubeCaptions, readYouTubeLanguages } from '../lib/page-subtitles.js'
import { ROMANIZATION_KEY, createRomanizer, forgetOldRomanizations, fromKelmaTransliteration, romanizable, romanizationMode, romanizationPreference, romanizeLine, toKelmaTransliteration, usesLatinScript } from '../lib/romanization.js'
import { createPageReader } from '../lib/page-reader.js'
import { scenePayload } from '../lib/scene-payload.js'
import { DEFAULT_SERVER } from '../lib/server-url.js'
import { KEYS, storeGet, storeSet } from '../lib/store.js'
import { syncDecks } from '../lib/sync-client.js'
import { encode, pronunciationGuideAi, suggestTranslations, translateLines } from '../lib/study-ai.js'
import { dialectWord as dialectWordOnKey, grammarTip, speak, writeCardContent } from '../lib/card-writer.js'
import { decodeToWav, wikimediaPhoto, wikimediaPronunciation } from '../lib/free-media.js'
import { bothSidesForDeck } from '../lib/kelma-note.js'
import { loadKelmaStudy, loadLocalStudy, saveKelmaStudy, saveLocalStudy } from '../lib/study-settings.js'
import { createStudyTimer } from '../lib/study-timer.js'
import { allowTabAudio, createTabAudio, playedWindow, tabAudioSupported } from '../lib/tab-audio.js'
import { browserDecode, tappedLineAudio } from '../lib/scene-audio.js'
import { clock, cuesToSrt, joinCues, normalizeCues, parseAnySubtitles, parseSubtitles, stripSoundNotes, subtitlePlaylistPieces } from '../lib/subtitles.js'
import { ownRomanizations, withRomanLines } from '../lib/both-scripts.js'
import { connectWords, kelmaWords, localWords, kelmaModelWords } from '../lib/word-store.js'
import { ownModelWords, pickWordSource, sharedLexicon } from '../lib/own-words.js'
import { cleanSelection, phraseRuns, rememberSplits, splitOf, textParts, unspacedLanguage, wordKey } from '../lib/words.js'
import { createAssistant } from './assistant.js'
import { CONNECT_KEY, CONNECT_ONLY, createConnectCards, sceneMedia } from './connect-cards.js'
import { createReviewCards } from './review-cards.js'
import { createLookup } from './lookup.js'
import { createCardEditor } from './card-editor.js'
import { createReviewBreaks } from './review-breaks.js'
import { createProgressView } from './progress-view.js'
import { recapParts, sessionRecap } from '../lib/progress.js'
import { createInspector } from './inspector.js'
import { createCardLinker } from './card-linker.js'
import { KELMA_ORIGINS, kelmaPage } from '../lib/media-policy.js'
import { createKelmaCardMaker } from './kelma-card-maker.js'
import { createKelmaCards } from './kelma-cards.js'
import { createSubtitlesSheet } from './subtitles-sheet.js'

const api = globalThis.browser ?? globalThis.chrome
const $ = id => document.getElementById(id)
const TEXT_MODEL = 'lle.openRouterTextModel'
const ORIGINS = { youtube: 'YouTube captions', speech: 'from the speech', picture: 'from the picture', page: 'from the page', file: 'uploaded', edited: 'your edits', saved: 'saved' }
const TABS = ['inspector', 'cards', 'transcript', 'assistant']
const PLAYBACK = 'lle.playback'
const OFFSET_STEP = 0.25

async function account() {
  const stored = await storeGet([KEYS.server, KEYS.syncUser, KEYS.syncToken])
  const server = stored[KEYS.server]
  const user = stored[KEYS.syncUser]
  const token = stored[KEYS.syncToken]
  if (!server || !user || !token) throw new Error('Sign in to KelmaSync first.')
  return { owner: JSON.stringify([server, user.trim().toLowerCase()]), server, token }
}

export function wireStudyPanel({ getOpenRouterKey, hasOpenRouterKey = () => false, openKeySettings }) {
  let session = null // { owner, server, token, kelmaToken }
  let kelma = null // Kelma's API, for a Kelma account on Kelma's server
  let study = { deck: '', decks: [], from: '', to: '', languages: {}, videoSettings: {} }
  let words = localWords('none', { from: '' })
  let page = null // the followed tab's page (pageSource)
  let tabId
  let tabTitle = ''
  let track = null // { cues, title, lang }
  let playing = -1
  let busy = false
  let makingSubtitles = null // { percent } while Kelma makes this video's subtitles
  let following = 0
  let pendingAccess = null
  let suggested = null // { code, page } a language this video is in
  const dismissed = new Set() // pages whose language suggestion was dismissed
  const visited = new Map() // tabId -> { sourceKey, track }: coming back doesn't search again
  let romanPreference = romanizationPreference() // on, under each word, until the learner changes it
  let romanAhead = { start: -1, end: -1 } // the lines romanized ahead of playback
  let romanTrouble = false // a romanization error was shown for this track
  let textModel = '' // the OpenRouter model for meanings and romanization
  // Playback options, kept in this browser: pause at each line's end, pause on a
  // tap, speed, the translation line. The timing (offset) is kept per video.
  // Playback and look on the video (kept in this browser), asbplayer's modes too.
  const PLAYBACK_DEFAULTS = {
    autoPause: false, pauseAt: 'end', pauseOnTap: true, rate: 1, translation: false, readingAids: false,
    condensed: false, fastForward: false, repeat: 0, lastRepeat: 1, show: 'always', blur: false, size: 1, background: 0.74, place: 'bottom', shortcuts: true,
    hoverPause: false, hideNotes: false, recordTab: false
  }
  let playback = { ...PLAYBACK_DEFAULTS }
  // Reading aids (Kelma accounts): furigana (Japanese) or tone colours (Chinese), per word.
  const readings = new Map() // word -> parts, or null (none, or still asked), for readingsKind
  let readingsKind = ''
  let readingsTrouble = false
  let offset = 0
  let translationAhead = { start: -1, end: -1 }
  let translationTrouble = false
  // Kelma accounts: the dialect spoken in this video (for the deck), and whether
  // its subtitles are written in it (dialect mode), as kelma.tech keeps them.
  let videoDialect = { name: '', mode: false, sourceKey: '' }
  let lastPlayer = null // the video's time, as the line last reported it
  // How much of the video the learner understands: the share of its words
  // (counted each time) they know (young, mature, ignored), as kelma.tech's meter.
  let comprehension = { pct: null, first: null }
  let comprehensionTimer = 0
  let streaksOn = true // Kelma account: new-lemma dots show only while streaks are on
  let lemmaMarks = new Map() // word key -> { lemma, added }, from Kelma, for the new-lemma dots
  let lemmaTimer = 0
  let lemmaTicket = 0
  let cardLinker = null // Kelma accounts: a word linked to a card they already have

  // ---- Feedback ---------------------------------------------------------------
  let toastTimer = 0
  function status(text) {
    const toast = $('study-status')
    clearTimeout(toastTimer)
    if (!text) { toast.classList.remove('show'); return }
    toast.textContent = text
    toast.classList.add('show')
    toastTimer = setTimeout(() => toast.classList.remove('show'), 4200)
  }

  function trackStatus(text, dot = 'idle') {
    $('overlay-status').textContent = text
    $('track-dot').dataset.state = dot
  }
  const lines = () => `${track.cues.length.toLocaleString()} line${track.cues.length === 1 ? '' : 's'}`

  async function run(work, { inDialog = false } = {}) {
    if (busy) return
    busy = true
    render()
    const output = inDialog ? $('subtitles-dialog-error') : $('study-error')
    $('study-error').hidden = true
    $('subtitles-dialog-error').hidden = true
    try {
      await work()
    } catch (err) {
      output.textContent = err.message || 'Something went wrong. Try again.'
      output.hidden = false
    } finally {
      busy = false
      await editor.refreshPending().catch(() => {})
      render()
    }
  }

  function render() {
    // While Kelma makes subtitles the button says so, and opens the sheet with their progress.
    $('open-subtitles').disabled = busy && !$('subtitles-dialog').open && !makingSubtitles
    $('open-subtitles').textContent = makingSubtitles ? `Making subtitles…${makingSubtitles.percent ? ` ${makingSubtitles.percent}%` : ''}` : 'Subtitles'
    $('toggle-overlay').hidden = !track
    $('toggle-overlay').textContent = overlay.connected ? 'Hide' : 'Show'
    renderRoman()
    renderLemmas()
    renderPlayback()
    renderDialect()
    renderLive()
    editor.render(busy)
    sheet.render(busy)
  }

  // ---- Study timer (Kelma accounts) --------------------------------------------------
  // Today's study time for the deck, counted while the learner studies and
  // logged each minute: it earns XP for the streak and today's goal.
  const timer = createStudyTimer({
    load: deck => kelma ? kelma.studyTimes(deck) : Promise.resolve([]),
    log: async (deck, seconds) => {
      if (!kelma) return
      await kelma.logStudyTime(deck, seconds)
      void shareProgress()
    },
    onChange: renderTimer,
    onNotice: status
  })
  let studySession = null // { at, before }: the study stretch the timer is counting
  function renderTimer(state = timer.state) {
    reviewBreaks?.immersion(state.running, state.deck)
    // A stretch of study ends: its recap (kelma.tech's), when it was worth one.
    if (state.running && !studySession) studySession = { at: Date.now(), before: progressView.progress }
    else if (!state.running && studySession) {
      const { at, before } = studySession
      studySession = null
      if (kelma && before && Date.now() - at >= 5 * 60_000) {
        void kelma.progress().then(after => {
          const parts = recapParts(sessionRecap(before, after, (Date.now() - at) / 1000))
          if (parts.length) status(`This session: ${parts.join(' · ')}`)
          applyProgress(after)
        }, () => {})
      }
    }
    $('today').hidden = !kelma
    $('study-timer').hidden = !kelma
    $('study-timer').classList.toggle('running', state.running)
    $('timer-text').textContent = state.text
    const toggle = $('timer-toggle')
    toggle.querySelector('use').setAttribute('href', state.running ? '#i-pause' : '#i-play')
    toggle.setAttribute('aria-label', state.running ? 'Pause the timer' : 'Start the timer')
    toggle.title = state.running ? 'Pause' : 'Start'
    toggle.disabled = state.stopped || !state.deck
    $('timer-stop').setAttribute('aria-pressed', String(state.stopped))
    $('timer-stop').title = state.stopped ? 'Stopped — click to release' : 'Stop it from starting by itself'
  }
  // ---- Progress (Kelma accounts): the flames, today's goal, the streak on the toolbar button ----
  // Celebrations one after another (several can come at once).
  const celebrations = []
  let celebrating = false
  function nextCelebration() {
    const text = celebrations.shift()
    celebrating = Boolean(text)
    if (!text) return
    status(text)
    setTimeout(nextCelebration, 4600)
  }
  const progressView = createProgressView({
    storage: { get: storeGet, set: storeSet },
    onCelebrate(text) {
      celebrations.push(text)
      if (!celebrating) nextCelebration()
    }
  })
  function applyProgress(progress) {
    if (!progress) return
    progressView.set(progress, study.from)
    const badge = progressView.badge()
    if (badge) void api.runtime.sendMessage({ type: 'lle-progress', progress: badge }).catch(() => {})
    if (session) void progressView.celebrate(session.owner)
  }
  async function shareProgress() {
    applyProgress(await kelma?.progress().catch(() => null))
  }
  // Something that earns XP happened (a card, a word): progress follows shortly.
  let progressTimer = 0
  const progressSoon = () => { clearTimeout(progressTimer); if (kelma) progressTimer = setTimeout(() => void shareProgress(), 3000) }
  setInterval(() => { if (kelma && document.visibilityState === 'visible') void shareProgress() }, 5 * 60_000)
  $('progress-button').addEventListener('click', () => progressView.open())
  const studying = () => { if (kelma) timer.activity() }
  $('timer-toggle').addEventListener('click', () => timer.toggle())
  $('timer-stop').addEventListener('click', () => timer.toggleStop())
  for (const type of ['pointerdown', 'keydown', 'wheel', 'input', 'change', 'mousemove']) document.addEventListener(type, studying, { capture: true, passive: true })
  window.addEventListener('pagehide', () => void timer.flush())

  // ---- Tabs ----------------------------------------------------------------------
  function selectTab(name) {
    for (const tab of TABS) {
      const on = tab === name
      $(`tab-${tab}`).setAttribute('aria-selected', String(on))
      $(`tab-${tab}`).tabIndex = on ? 0 : -1
      $(`panel-${tab}`).hidden = !on
    }
    if (name === 'transcript') scrollToPlaying()
    if (name === 'cards' && kelma && !connectCards.active() && !kelmaCardMaker.ready) void kelmaCards.show(kelmaCards.queue || 'ready')
    if (name === 'assistant') assistant.open()
  }
  for (const tab of TABS) $(`tab-${tab}`).addEventListener('click', () => selectTab(tab))
  document.querySelector('.tabs').addEventListener('keydown', event => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    if (!step) return
    const shown = TABS.filter(tab => !$(`tab-${tab}`).hidden)
    const index = shown.findIndex(tab => $(`tab-${tab}`).getAttribute('aria-selected') === 'true')
    const next = shown[(index + step + shown.length) % shown.length]
    selectTab(next)
    $(`tab-${next}`).focus()
  })

  // ---- What is studied ---------------------------------------------------------------
  function renderStudy() {
    const chip = $('study-chip')
    const ready = study.from && study.to
    $('summary-languages').textContent = ready ? `${study.from} → ${study.to}` : 'Choose a language'
    chip.classList.toggle('empty-state', !ready)
    chip.title = study.deck ? `New cards go to ${study.deck}` : 'What you study'
    renderDecks()
    cardMakerSettings()
    renderCardPlan()
    for (const [id, value] of [['study-from', study.from], ['study-to', study.to]]) {
      const select = $(id)
      if (select.options.length <= 1) select.append(...LANGUAGES.filter(item => item.name !== 'Classical Greek' || id === 'study-from').map(item => new Option(item.name)))
      if (value && ![...select.options].some(option => option.value === value)) select.append(new Option(value))
      select.value = value || ''
    }
    $('study-setup-help').textContent = kelma ? 'Kelma remembers the languages for each deck, here and on kelma.tech.' : 'Kelma remembers the languages for each deck in this browser.'
  }

  function setupOpen(open) {
    $('study-setup').hidden = !open
    $('study-chip').setAttribute('aria-expanded', String(open))
    if (open) void refreshDecks()
    else showNewDeck(false)
  }

  // ---- Decks -----------------------------------------------------------------------------------
  // The learner's decks (Kelma's, or the sync server's and the ones made here),
  // and New deck… to make one.
  const NEW_DECK = '\u0000new'
  function renderDecks() {
    const select = $('study-deck')
    const names = [...new Set([...study.decks, study.deck].filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }))
    const options = names.map(name => new Option(name, name))
    if (!study.deck) {
      const choose = new Option(names.length ? 'Choose a deck' : 'No decks yet', '')
      choose.disabled = true
      options.unshift(choose)
    }
    options.push(new Option('New deck…', NEW_DECK))
    select.replaceChildren(...options)
    select.value = study.deck || ''
  }
  async function refreshDecks() {
    try {
      if (connectCards.active()) study.decks = await connectCards.decks()
      else if (kelma) study.decks = await kelma.decks()
      else if (session?.token) study.decks = [...new Set([...await syncDecks(session.server, session.token), ...study.decks])]
      if (document.activeElement !== $('study-deck')) renderDecks()
    } catch { /* the decks known already stay */ }
  }
  async function createDeck(name) {
    if (connectCards.active()) {
      await connectCards.createDeck(name)
      study.decks = [...study.decks, name]
    } else if (kelma) {
      const result = await kelma.createDeck(name)
      study.decks = Array.isArray(result?.decks) && result.decks.length ? result.decks : [...study.decks, name]
    } else {
      // A sync server makes the deck with its first card.
      study.decks = [...study.decks, name]
    }
  }
  // An existing deck by the name (any case), else a new one; then it's used.
  async function useDeck(name, patch = {}) {
    const existing = study.decks.find(deck => deck.toLocaleLowerCase() === name.toLocaleLowerCase())
    if (!existing) await createDeck(name)
    await changeStudy({ ...patch, deck: existing || name })
    return existing || name
  }
  function showNewDeck(open) {
    $('new-deck').hidden = !open
    if (open) { $('new-deck-name').value = ''; $('new-deck-name').focus() }
  }
  $('study-deck').addEventListener('change', () => {
    const value = $('study-deck').value
    if (value === NEW_DECK) { $('study-deck').value = study.deck || ''; showNewDeck(true); return }
    if (value && value !== study.deck) void changeStudy({ deck: value })
  })
  $('new-deck-cancel').addEventListener('click', () => showNewDeck(false))
  $('new-deck').addEventListener('submit', async event => {
    event.preventDefault()
    const name = $('new-deck-name').value.trim().replace(/\s+/g, ' ')
    if (!name) return
    $('new-deck-create').disabled = true
    try {
      const deck = await useDeck(name)
      showNewDeck(false)
      status(deck === name ? `New cards go to ${deck}` : `${deck} already exists — new cards go there`)
    } catch (err) {
      status(`The deck couldn’t be made: ${err.message}`)
    } finally {
      $('new-deck-create').disabled = false
    }
  })
  $('study-chip').addEventListener('click', () => setupOpen($('study-setup').hidden))

  async function saveStudy() {
    try {
      if (kelma) study.videoSettings = await saveKelmaStudy(kelma, study)
      else if (session) await saveLocalStudy(session.owner, study)
      return true
    } catch (err) {
      status(`Not saved: ${err.message}`)
      return false
    }
  }

  async function changeStudy(patch, { follow = true } = {}) {
    const before = study.from
    study = { ...study, ...patch }
    if (patch.deck !== undefined) cardLinker?.deckChanged()
    if (patch.deck !== undefined && study.languages[study.deck]) {
      study.from = study.languages[study.deck].from || study.from
      study.to = study.languages[study.deck].to || study.to
    }
    if (study.deck && study.from && study.to) {
      study.languages = { ...study.languages, [study.deck]: { ...study.languages[study.deck], from: study.from, to: study.to } }
    }
    renderStudy()
    void romanizer.setLanguage(romanLanguage())
    if (kelma) { void timer.setDeck(study.deck); applyProgress(progressView.progress) }
    render()
    await saveStudy()
    if (study.from !== before) {
      await loadWords()
      if (follow) await followTab(await activeTab(), { force: true })
    }
    renderSuggestion()
  }
  $('study-from').addEventListener('change', () => void changeStudy({ from: $('study-from').value }))
  $('study-to').addEventListener('change', () => void changeStudy({ to: $('study-to').value }))

  // The video's language, when the learner hasn't chosen one: filled in for them.
  async function adoptLanguage(code, why) {
    const name = languageName(code)
    if (!name) return false
    const own = browserLanguage()
    const to = study.to && study.to !== name ? study.to : (own !== name ? own : 'English')
    await changeStudy({ from: name, to }, { follow: false })
    status(`Studying ${name} — detected from ${why}`)
    return true
  }

  // A video in another language than the deck's: offer the deck for it.
  function renderSuggestion() {
    const box = $('language-suggestion')
    const name = suggested && languageName(suggested.code)
    const current = languageCode(study.from)
    if (!name || !current || suggested.code === current || dismissed.has(suggested.page) || suggested.page !== page?.sourceKey) {
      box.hidden = true
      return
    }
    const deck = Object.entries(study.languages).find(([, value]) => languageCode(value.from) === suggested.code)?.[0]
    $('suggestion-text').textContent = `This video is in ${name}.`
    $('suggestion-accept').textContent = deck ? `Switch to ${deck}` : `Study ${name}`
    $('suggestion-accept').onclick = () => {
      box.hidden = true
      void (deck ? changeStudy({ deck }) : useDeck(name, { from: name }).catch(err => status(`The deck couldn’t be made: ${err.message}`)))
    }
    box.hidden = false
  }
  $('suggestion-dismiss').addEventListener('click', () => {
    if (suggested) dismissed.add(suggested.page)
    $('language-suggestion').hidden = true
  })

  // ---- The learner's words -------------------------------------------------------------
  async function openRouterSuggest(text, context, dialect = '') {
    const token = getOpenRouterKey()
    const model = (await storeGet(TEXT_MODEL))[TEXT_MODEL]
    if (!token || !model) return []
    return suggestTranslations({ token, model, text, context, from: study.from, to: study.to, dialect })
  }
  // A dialect's pronunciation guide for a word, on the learner's OpenRouter key (without Kelma).
  async function openRouterGuide({ text, from, dialect }) {
    const token = getOpenRouterKey()
    const model = (await storeGet(TEXT_MODEL))[TEXT_MODEL]
    if (!token || !model) return ''
    return pronunciationGuideAi({ token, model, text, from, dialect })
  }

  async function loadWords() {
    words = kelma
      // (On the new model, the API works the words out: kelmaModelWords; otherwise as before.)
      ? kelmaModelWords(kelma, {
        // (Read when a word is saved: Auto Meaning as it is now.)
        from: study.from, to: study.to, videoSettings: () => study.videoSettings, onPending: wordsSoon,
        extra: () => ({ deck: study.deck, ...(videoDialect.mode && videoDialect.name ? { dialect: videoDialect.name } : {}) })
      })
      // Without Kelma: worked out here with the lexicon (own-words.js), over the tables on the
      // learner's KelmaSync server or in this browser, with the cards of KelmaSync, Kelma Review or
      // Anki; phrases, and languages without a net, on the word list as before.
      : ownModelWords({
        owner: session?.owner || 'none',
        from: study.from,
        dialect: deckDialect(study.deck).name,
        legacy: connectCards.active()
          // Kelma Review or Anki on this computer: the states of the learner's cards, under their own marks.
          ? connectWords(session?.owner || 'none', { from: study.from, suggest: openRouterSuggest, cardStates: options => connectCards.cardWordStates(options) })
          : localWords(session?.owner || 'none', { from: study.from, suggest: openRouterSuggest }),
        source: pickWordSource({ session, owner: session?.owner || 'none', connect: connectCards })
      })
    wordsLoadedAt = Date.now()
    if (study.from) await words.load().catch(err => status(`Couldn’t load your words: ${err.message}`))
    if (track) await words.resolve?.(track.cues.map(cue => cue.text)).catch(() => {})
    repaintStates()
    inspector.refresh()
  }

  // The learning states of the track's words, for the line on the video.
  function trackStates() {
    const states = {}
    if (!track) return states
    const seen = new Set()
    for (const cue of track.cues) {
      for (const part of textParts(cue.text, lineLanguage())) {
        if (!part.word) continue
        const key = wordKey(part.text)
        if (seen.has(key)) continue
        seen.add(key)
        const state = words.list.stateOf(part.text)
        if (state) states[key] = state
      }
    }
    return states
  }

  // Words that would be a new lemma: Kelma's marks, with what the learner just
  // changed on screen counted at once (kelma.tech's rule).
  const dotsShown = () => Boolean(kelma) && streaksOn && study.videoSettings?.newLemmaDots === true
  const dottedWords = states => {
    if (!dotsShown()) return new Set()
    // The new model: the API's dots (a word whose lemma isn't the learner's), as of now.
    if (words.model && track) return new Set(track.cueKeys.flat().filter(key => !states[key] && words.model.dotOf(key)))
    return lemmaMarks.size ? newLemmaKeys(lemmaMarks, key => states[key]) : new Set()
  }

  // The learner's phrases in each line: cue index -> runs of its words.
  function trackPhrases() {
    const out = {}
    if (!track) return out
    const unspaced = Boolean(unspacedLanguage(lineLanguage()))
    const { states: phrases, longest } = words.list.phrases()
    if (!unspaced && !phrases.size) return out
    // Without spaces, a compound the learner saved is several of the browser's words.
    const lookup = unspaced ? joined => (words.list.entry(joined) ? words.list.stateOf(joined) : null) : joined => phrases.get(joined) || null
    track.cueKeys.forEach((keys, index) => {
      const runs = phraseRuns(keys, lookup, { joinWith: unspaced ? '' : ' ', maxLength: unspaced ? 6 : longest })
      if (runs.length) out[index] = runs
    })
    return out
  }

  const KNOWN = new Set(['young', 'mature', 'ignore'])
  function measure(states) {
    if (!track) return null
    let total = 0
    let known = 0
    for (const keys of track.cueKeys) {
      for (const key of keys) {
        if (!/\p{L}/u.test(key)) continue
        total++
        if (KNOWN.has(states[key])) known++
      }
    }
    return total ? Math.round((known / total) * 100) : null
  }
  const comprehensionText = () => (comprehension.pct === null ? '' : ` · you know ${comprehension.pct}% of the words${
    comprehension.first !== null && comprehension.pct > comprehension.first ? ` (+${comprehension.pct - comprehension.first})` : ''}`)
  // Kelma accounts: kept per video, so the change since the first time shows.
  function recordComprehension() {
    clearTimeout(comprehensionTimer)
    const key = videoDialect.sourceKey || page?.sourceKey
    if (!kelma || !key || page?.local || comprehension.pct === null) return
    comprehensionTimer = setTimeout(() => {
      void kelma.recordComprehension(key, comprehension.pct, study.from).then(result => {
        if (Number.isFinite(result?.record?.first)) comprehension.first = result.record.first
        if (overlay.connected) live()
      }, () => {})
    }, 4000)
  }

  function repaintStates() {
    repaintReader()
    const states = trackStates()
    const pct = measure(states)
    if (pct !== comprehension.pct) {
      comprehension.pct = pct
      if (overlay.connected) live()
      recordComprehension()
    }
    const dotted = dottedWords(states)
    const phrases = trackPhrases()
    overlay.states(states, [...dotted], phrases)
    for (const item of $('transcript').children) {
      const runs = phrases[item.dataset.index] || []
      item.querySelectorAll('.tw').forEach((span, i) => {
        const run = runs.find(([first, last]) => i >= first && i <= last)
        const state = run ? run[2] : states[span.dataset.key]
        span.className = `tw${state ? ` s-${state}` : ''}${run ? ' ph' : ''}${!state && dotted.has(span.dataset.key) ? ' nl' : ''}`
      })
    }
  }

  // A kelma.tech setting changed here: the latest settings, so a change made on
  // the site meanwhile is kept, with this one.
  async function setKelmaSetting(patch) {
    if (!kelma) return false
    const latest = await kelma.videoSettings().catch(() => null)
    const before = study.videoSettings
    study.videoSettings = { ...(latest || study.videoSettings), ...patch }
    if (await saveStudy()) return true
    study.videoSettings = before
    return false
  }

  // ---- Dialect: the video's (kept by Kelma for a Kelma account's pages, here otherwise), else its deck's ----
  const DECK_DIALECTS = 'lle.deckDialects' // { owner: { deck: { dialect, mode } } } (a Kelma account's dialect is kelma.tech's)
  const VIDEO_DIALECTS = 'lle.videoDialects' // { owner: { sourceKey: { name, mode, at } } }
  let deckDialects = {}
  let videoDialects = {}
  const deckLanguage = deck => study.languages?.[deck]?.from || (deck === study.deck ? study.from : '')
  /** A deck's dialect: { name, mode } (videos start with it). */
  function deckDialect(deck) {
    const options = dialectsOf(deckLanguage(deck))
    const local = deckDialects[deck] || {}
    const chosen = kelma ? String(study.languages?.[deck]?.fromDialect || '') : String(local.dialect || '')
    const name = options.includes(chosen) ? chosen : ''
    return { name, mode: Boolean(name && local.mode) }
  }
  async function setDeckDialect(deck, patch) {
    const before = deckDialect(deck)
    const next = { ...before, ...patch }
    if (!next.name) next.mode = false
    deckDialects = { ...deckDialects, [deck]: { dialect: next.name, mode: next.mode } }
    const all = (await storeGet(DECK_DIALECTS))[DECK_DIALECTS] || {}
    await storeSet({ [DECK_DIALECTS]: { ...all, [session.owner]: deckDialects } })
    if (kelma && next.name !== before.name) {
      study.languages = { ...study.languages, [deck]: { ...study.languages[deck], fromDialect: next.name } }
      await saveStudy()
    }
    // The open video follows its deck when it had the deck's.
    if (deck === study.deck && page && videoDialect.name === before.name && videoDialect.mode === before.mode && !videoDialects[page.sourceKey]) {
      videoDialect = { ...videoDialect, name: next.name, mode: next.mode }
      renderDialect()
      inspector.refreshExtras()
    }
    renderLanguage()
  }
  function localVideoDialect(sourceKey) {
    const saved = videoDialects[sourceKey]
    const options = dialectsOf(study.from)
    if (saved && (saved.name === '' || options.includes(saved.name))) return { name: saved.name, mode: Boolean(saved.name && saved.mode), sourceKey }
    return { ...deckDialect(study.deck), sourceKey }
  }

  function renderDialect() {
    const options = dialectsOf(study.from)
    $('dialect-setting').hidden = !options.length || !page
    if ($('dialect-setting').hidden) return
    const select = $('video-dialect')
    if (select.dataset.language !== study.from) {
      select.replaceChildren(new Option(`Standard ${study.from}`, ''), ...options.map(name => new Option(name, name)))
      select.dataset.language = study.from
    }
    select.value = videoDialect.name
    $('dialect-mode').checked = videoDialect.mode
    $('dialect-mode').closest('label').hidden = !videoDialect.name
    $('dialect-note').textContent = videoDialect.name
      ? (videoDialect.mode ? `The inspector shows each word’s standard ${study.from} form` : `The inspector shows each word in ${videoDialect.name}`)
      : 'What’s spoken in this video'
  }
  async function setVideoDialect(patch) {
    if (!page) return
    videoDialect = { ...videoDialect, ...patch, sourceKey: videoDialect.sourceKey || page.sourceKey }
    if (!videoDialect.name) videoDialect.mode = false
    renderDialect()
    inspector.refreshExtras()
    renderCardPlan()
    try {
      if (kelma && !page.local) {
        await kelma.setVideoDialect({ sourceKey: videoDialect.sourceKey, deck: study.deck, language: study.from, dialect: videoDialect.name, dialectMode: videoDialect.mode })
      } else {
        // Kept here (no Kelma account, or a file): the latest 300 videos.
        videoDialects = { ...videoDialects, [videoDialect.sourceKey]: { name: videoDialect.name, mode: videoDialect.mode, at: Date.now() } }
        const keep = Object.entries(videoDialects).sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, 300)
        videoDialects = Object.fromEntries(keep)
        const all = (await storeGet(VIDEO_DIALECTS))[VIDEO_DIALECTS] || {}
        await storeSet({ [VIDEO_DIALECTS]: { ...all, [session.owner]: videoDialects } })
      }
    } catch (err) {
      status(`Not saved: ${err.message}`)
    }
  }
  $('video-dialect').addEventListener('change', event => void setVideoDialect({ name: event.target.value }))
  $('dialect-mode').addEventListener('change', event => void setVideoDialect({ mode: event.target.checked }))

  // ---- New-lemma dots ------------------------------------------------------------------------------
  // Kelma's synced setting (Word Knowledge Settings on kelma.tech): off unless
  // the learner turns it on, shown while streaks are on.
  function scheduleLemmas(fresh, wait) {
    clearTimeout(lemmaTimer)
    lemmaTimer = setTimeout(() => void loadLemmas(fresh), wait)
  }
  async function loadLemmas(fresh = false) {
    const ticket = ++lemmaTicket
    if (!dotsShown() || !track || !study.from) {
      if (lemmaMarks.size) { lemmaMarks = new Map(); repaintStates() }
      return
    }
    // The new model: the dots come with the words the API resolved.
    if (words.model) { repaintStates(); return }
    const keys = [...new Set(track.cueKeys.flat())].slice(0, 6000)
    try {
      const marks = await kelma.lemmas(study.from, keys, fresh)
      if (ticket !== lemmaTicket) return
      lemmaMarks = new Map(Object.entries(marks || {}))
      track.lemmas = lemmaMarks // back on this tab later, the dots show at once
    } catch {
      return // no dots this time; the subtitles show as before
    }
    repaintStates()
  }
  // A word's state changed or a card was added: the dots follow at once, and
  // Kelma's lemmas a moment later.
  function wordsChanged() {
    progressSoon()
    repaintStates()
    if (dotsShown()) scheduleLemmas(true, 1200)
    void cardLinker?.refresh()
  }

  // ---- A Kelma account's words stay fresh (kelma.tech's useKnownWordsRefresh) ----
  // Loaded once, they'd miss a card made or a word marked elsewhere: they load again
  // when the panel is back in view, every few minutes while it's open, soon after a
  // Kelma page saved some, and once the forms and meaning Kelma writes are there.
  let wordsLoadedAt = Date.now()
  let wordsSignal = 0
  let wordsSoonTimers = []
  function freshWords(force = false) {
    if (!kelma || !study.from || (!force && Date.now() - wordsLoadedAt < 30_000)) return
    wordsLoadedAt = Date.now()
    const store = words
    void store.load().then(() => { if (words === store) { wordsChanged(); inspector.refresh() } }, () => {})
  }
  // The new model: what changed since (cheap), each time the panel comes back.
  const freshStates = () => { if (words.model) void words.refresh().then(() => wordsChanged(), () => {}) }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { freshStates(); freshWords() } })
  window.addEventListener('focus', () => { freshStates(); freshWords() })
  setInterval(() => { if (document.visibilityState === 'visible') freshWords() }, 5 * 60_000)
  api.runtime.onMessage.addListener((message, sender) => {
    if (message?.type !== 'kelma-words-changed' || sender.id !== api.runtime.id) return
    let origin = ''
    try { origin = new URL(sender.url || '').origin } catch {}
    if (!kelmaPage(origin)) return
    clearTimeout(wordsSignal)
    wordsSignal = setTimeout(() => freshWords(true), 400)
  })
  // Kelma is writing a word's meaning (Auto Meaning).
  function wordsSoon() {
    wordsSoonTimers.forEach(clearTimeout)
    wordsSoonTimers = [4000, 12000].map(ms => setTimeout(() => freshWords(true), ms))
  }
  // Words saved here: Kelma's pages open in other tabs load them again.
  let tellTimer = 0
  function tellKelmaPages() {
    clearTimeout(tellTimer)
    tellTimer = setTimeout(() => {
      void api.tabs.query({ url: KELMA_ORIGINS.map(origin => `${origin}/*`) }).then(tabs => {
        for (const tab of tabs) void Promise.resolve(api.tabs.sendMessage(tab.id, { type: 'lle-words-changed' })).catch(() => {})
      }, () => {})
    }, 300)
  }

  function renderLemmas() {
    $('subtitle-lemmas').hidden = !kelma
    const input = $('lemma-dots')
    input.checked = study.videoSettings?.newLemmaDots === true
    input.disabled = !streaksOn
    $('lemma-note').textContent = streaksOn
      ? 'On words whose lemma you don’t have yet: a card or a mark adds one to your purple flame. Synced with kelma.tech.'
      : 'They show while your streaks are on. Turn streaks on at kelma.tech to use them.'
  }
  $('lemma-dots').addEventListener('change', async event => {
    const on = event.target.checked
    if (!kelma) return
    await setKelmaSetting({ newLemmaDots: on })
    renderLemmas()
    lemmaMarks = new Map()
    if (track) track.lemmas = lemmaMarks
    repaintStates()
    if (dotsShown()) scheduleLemmas(false, 0)
  })

  // ---- Playback options ----------------------------------------------------------------------------
  const overlayOptions = () => ({ ...playback, offset })
  const offsetKey = () => (page?.sourceKey ? `lle.offset:${page.sourceKey}` : '')
  async function loadOffset() {
    const key = offsetKey()
    const value = key ? Number((await storeGet(key).catch(() => ({})))[key]) : 0
    return Number.isFinite(value) ? value : 0
  }
  function renderPlayback() {
    $('playback').hidden = !track && !page
    const kind = readingKind()
    $('reading-aids').hidden = !track || !kind
    $('reading-aids').textContent = kind === 'tones' ? 'Tone colours' : 'Furigana'
    $('reading-aids').title = kind === 'tones' ? 'A colour for each tone (1 red, 2 green, 3 blue, 4 purple, neutral grey)' : 'The reading over kanji'
    $('reading-aids').setAttribute('aria-pressed', String(playback.readingAids))
    for (const id of ['auto-pause', 'translation-line']) $(id).hidden = !track
    $('playback-rate').closest('.pill').hidden = !track
    $('read-page').hidden = !page || !session || Boolean(page.local)
    $('read-page').setAttribute('aria-pressed', String(reader.on && reader.tabId === tabId))
    $('auto-pause').setAttribute('aria-pressed', String(playback.autoPause))
    $('translation-line').setAttribute('aria-pressed', String(playback.translation))
    // Any speed (shortcuts go in tenths): the list has it.
    const rates = $('playback-rate')
    if (![...rates.options].some(option => Number(option.value) === playback.rate)) {
      const option = new Option(`${playback.rate}×`, String(playback.rate))
      const after = [...rates.options].find(item => Number(item.value) > playback.rate)
      rates.insertBefore(option, after || null)
    }
    rates.value = String([...rates.options].find(option => Number(option.value) === playback.rate)?.value ?? playback.rate)
    $('pause-on-tap').checked = playback.pauseOnTap
    const checkRadio = (name, value) => { for (const input of document.querySelectorAll(`input[name="${name}"]`)) input.checked = input.value === String(value) }
    checkRadio('pause-at', playback.autoPause ? playback.pauseAt : 'off')
    checkRadio('repeat', playback.repeat === 'always' ? 'always' : playback.repeat || 0)
    checkRadio('size', playback.size)
    checkRadio('background', playback.background)
    checkRadio('place', playback.place)
    checkRadio('show', playback.show)
    $('condensed').checked = playback.condensed
    $('fast-forward').checked = playback.fastForward
    $('blur').checked = playback.blur
    $('shortcuts').checked = playback.shortcuts
    $('hover-pause').checked = playback.hoverPause
    $('hide-notes').checked = playback.hideNotes
    $('record-tab-setting').hidden = !tabAudio || !drmVideo
    $('record-tab').checked = playback.recordTab
    $('record-tab-note').textContent = !tabAudio ? '' : tabAudio.active && tabAudio.tabId === tabId ? 'Recording · the last 2½ minutes are kept on this computer'
      : tabAudioTrouble || 'Copy-protected video: cards get the audio of lines you’ve heard'
    $('video-options').hidden = !track
    $('offset-value').textContent = offset === 0 ? 'In sync with the video'
      : `${Math.abs(offset).toFixed(2).replace(/0$/, '')} s ${offset > 0 ? 'later' : 'earlier'} than the video`
    $('offset-reset').hidden = offset === 0
  }
  function setPlayback(patch) {
    playback = { ...playback, ...patch }
    void storeSet({ [PLAYBACK]: playback }).catch(() => {})
    overlay.options(overlayOptions())
    renderPlayback()
  }
  $('auto-pause').addEventListener('click', () => setPlayback({ autoPause: !playback.autoPause }))
  $('video-options').addEventListener('click', () => { renderPlayback(); if (overlay.connected) overlay.audioTracks(); $('video-dialog').showModal() })

  // The video's audio tracks (Netflix, YouTube's dubs, files with several): one to choose.
  function renderAudioTracks(tracks) {
    const usable = tracks.filter(track => track && typeof track.id === 'string' && track.id)
    $('audio-track-setting').hidden = usable.length < 2
    const select = $('audio-track')
    select.replaceChildren(...usable.map(track => new Option(String(track.label || track.lang || track.id).slice(0, 60), track.id, false, Boolean(track.current))))
  }
  $('audio-track').addEventListener('change', event => { overlay.setAudioTrack(event.target.value); status('Switching the audio…') })
  const onRadio = (name, apply) => {
    for (const input of document.querySelectorAll(`input[name="${name}"]`)) input.addEventListener('change', () => { if (input.checked) apply(input.value) })
  }
  onRadio('pause-at', value => setPlayback(value === 'off' ? { autoPause: false } : { autoPause: true, pauseAt: value }))
  onRadio('repeat', value => setPlayback({ repeat: value === 'always' ? 'always' : Number(value), ...(value !== '0' ? { lastRepeat: value === 'always' ? 'always' : Number(value) } : {}) }))
  onRadio('size', value => setPlayback({ size: Number(value) }))
  onRadio('background', value => setPlayback({ background: Number(value) }))
  onRadio('place', value => setPlayback({ place: value }))
  onRadio('show', value => setPlayback({ show: value }))
  // A copy-protected video's sound, recorded for its cards (asked from this click the first time).
  $('record-tab').addEventListener('change', async event => {
    const on = event.target.checked
    if (on && !(await allowTabAudio())) {
      event.target.checked = false
      tabAudioTrouble = 'Kelma needs your permission to record the tab’s sound.'
      renderPlayback()
      return
    }
    setPlayback({ recordTab: on })
    if (on) void recordTab()
    else tabAudio?.stop()
  })

  // Notes for the hard of hearing: the track again, with or without them.
  $('hide-notes').addEventListener('change', event => {
    setPlayback({ hideNotes: event.target.checked })
    if (!track?.source || track.live || !tabId) return
    void api.tabs.get(tabId).then(tab => setTrack(track.source, tab), () => {})
  })
  for (const [id, key] of [['condensed', 'condensed'], ['fast-forward', 'fastForward'], ['blur', 'blur'], ['shortcuts', 'shortcuts'], ['hover-pause', 'hoverPause']]) {
    $(id).addEventListener('change', event => setPlayback({ [key]: event.target.checked }))
  }

  // From the keyboard on the video (as asbplayer's): modes, speed, timing.
  function onShortcut({ action, value }) {
    if (action === 'auto-pause') setPlayback({ autoPause: !playback.autoPause })
    else if (action === 'condensed') setPlayback({ condensed: !playback.condensed })
    else if (action === 'fast-forward') setPlayback({ fastForward: !playback.fastForward })
    else if (action === 'repeat') setPlayback({ repeat: playback.repeat ? 0 : playback.lastRepeat || 1 })
    else if (action === 'translation') { $('translation-line').click(); return }
    if (!Number.isFinite(Number(value))) return
    const round = (number, step) => Math.round(number / step) * step
    if (action === 'rate-by') setPlayback({ rate: Math.max(0.25, Math.min(4, +round(playback.rate + Number(value), 0.05).toFixed(2))) })
    else if (action === 'offset-by') shiftTiming(Math.max(-30, Math.min(30, +round(offset + Number(value), 0.05).toFixed(2))))
    else if (action === 'offset') shiftTiming(Math.max(-30, Math.min(30, Number(value))))
  }
  $('reading-aids').addEventListener('click', () => {
    readingsTrouble = false
    setPlayback({ readingAids: !playback.readingAids })
    paintTranscriptReadings()
    readAhead(Math.max(0, playing))
  })

  // Reading aids from Kelma's dictionaries, for the line and the next few.
  function readingKind() {
    if (!kelma) return ''
    const code = languageCode(romanLanguage())
    return code === 'ja' ? 'furigana' : code === 'zh' ? 'tones' : ''
  }
  const HAN = /[\u3400-\u9fff\uf900-\ufaff]/
  async function readAhead(index) {
    if (!track || !playback.readingAids || !readingKind() || readingsTrouble) return
    // (The same characters read differently in Japanese and Chinese.)
    if (readingsKind !== readingKind()) { readings.clear(); readingsKind = readingKind() }
    const texts = []
    for (let i = Math.max(0, index); i < Math.min(track.cues.length, index + 5); i++) {
      for (const part of textParts(track.cues[i].text, lineLanguage())) {
        if (part.word && HAN.test(part.text) && !readings.has(part.text) && !texts.includes(part.text)) texts.push(part.text)
      }
    }
    if (!texts.length) return
    for (const text of texts) readings.set(text, null)
    try {
      const map = await kelma.readingAids(romanLanguage(), texts.slice(0, 80))
      const fresh = {}
      for (const text of texts) if (Array.isArray(map?.[text]) && map[text].length) { readings.set(text, map[text]); fresh[text] = map[text] }
      if (Object.keys(fresh).length) { overlay.readings(fresh); paintTranscriptReadings() }
    } catch {
      readingsTrouble = true // not again for this video (turning them on again retries)
      for (const text of texts) readings.delete(text)
    }
  }
  // The transcript's words with their reading aids (or plain again).
  function paintTranscriptReadings() {
    if (!track) return
    for (const span of $('transcript').querySelectorAll('.tw')) {
      const text = span.dataset.text || span.textContent
      span.dataset.text = text
      const parts = playback.readingAids ? readings.get(text) : null
      if (!parts) { if (span.childElementCount) span.textContent = text; continue }
      span.replaceChildren(...parts.map(part => {
        const value = String(part?.t || '')
        if (part?.r) { const ruby = document.createElement('ruby'); const rt = document.createElement('rt'); rt.textContent = String(part.r); ruby.append(value, rt); return ruby }
        if (part?.tone >= 1 && part.tone <= 5) { const tone = document.createElement('span'); tone.className = `tone${part.tone}`; tone.textContent = value; return tone }
        return document.createTextNode(value)
      }))
    }
  }
  $('pause-on-tap').addEventListener('change', event => setPlayback({ pauseOnTap: event.target.checked }))
  $('playback-rate').addEventListener('change', event => setPlayback({ rate: Number(event.target.value) || 1 }))
  $('translation-line').addEventListener('click', () => {
    setPlayback({ translation: !playback.translation })
    paintTranscriptTranslations()
    if (playback.translation) {
      translationTrouble = false
      if (!translationSource()) status(kelma ? 'Choose the language to translate to at the top.' : 'The translation line comes from your OpenRouter key. Unlock it and choose a model in Settings → Your OpenRouter key.')
      void startTranslations()
    }
  })
  function shiftTiming(next) {
    offset = Math.round(next * 100) / 100
    const key = offsetKey()
    if (key) void (offset ? storeSet({ [key]: offset }) : api.storage.local.remove(key)).catch(() => {})
    overlay.options(overlayOptions())
    renderPlayback()
  }
  $('offset-earlier').addEventListener('click', () => shiftTiming(offset - OFFSET_STEP))
  $('offset-later').addEventListener('click', () => shiftTiming(offset + OFFSET_STEP))
  $('offset-reset').addEventListener('click', () => shiftTiming(0))

  // The translation line: a track already in the learner's language (the
  // page's, or YouTube's through Kelma) matched by time; else lines translated
  // a few ahead of playback (Kelma, or the learner's OpenRouter key).
  function translationSource() {
    const from = romanLanguage()
    const to = study.to
    if (!from || !to || languageCode(from) === languageCode(to)) return null
    const dialect = videoDialect.mode ? videoDialect.name : ''
    if (kelma) return { lines: texts => kelma.translateLines(texts, { from, to, deck: study.deck, dialect }) }
    const token = getOpenRouterKey()
    if (!token || !textModel) return null
    return { lines: texts => translateLines({ token, model: textModel, lines: texts, from, to, dialect }) }
  }
  const translator = createLineTranslator({
    source: translationSource,
    onUpdate(fresh) {
      overlay.translations(fresh)
      paintTranscriptTranslations(fresh)
    }
  })
  async function matchTranslationTrack() {
    const to = languageCode(study.to)
    if (!to || !track || languageCode(romanLanguage()) === to) return
    const ticket = track
    const tab = tabId ? await api.tabs.get(tabId).catch(() => null) : null
    const own = tab ? pickPageTrack(await readTracks(tab), to) : null
    let other = own ? await cuesOfTrack(own).catch(() => []) : []
    if (!other.length && kelma && page?.youtubeId) {
      const youtube = await kelma.youtubeSubtitles(page.youtubeId, to).catch(() => null)
      other = youtube ? parseSubtitles(youtube.srt) : []
    }
    if (ticket === track && other.length) translator.fill(alignTranslations(track.cues, other))
  }
  async function startTranslations() {
    if (!track || !playback.translation) return
    if (!track.translationMatched) {
      track.translationMatched = true
      await matchTranslationTrack().catch(() => {})
    }
    translationAhead = { start: -1, end: -1 }
    translateAhead(Math.max(0, playing))
  }
  function translateAhead(index) {
    if (!track || !playback.translation || !translationSource()) return
    const from = Math.max(0, index)
    if (from >= translationAhead.start && from + 4 < translationAhead.end) return
    translationAhead = { start: from, end: Math.min(track.cues.length, from + 12) }
    void translator.request(from, translationAhead.end).catch(err => {
      if (translationTrouble) return
      translationTrouble = true
      status(`The translation line isn’t available right now. ${err?.message || ''}`.trim())
    })
  }
  function paintTranscriptTranslations(fresh = null) {
    if (!track) return
    for (const item of $('transcript').children) {
      const index = Number(item.dataset.index)
      if (fresh && !(index in fresh)) continue
      const line = item.querySelector('.translation')
      const text = playback.translation ? translator.get(index) : ''
      line.textContent = text
      line.hidden = !text
    }
  }

  // ---- Reading mode: the words of the page itself ------------------------------------------------
  const pageKeys = new Set()
  let pageStates = {} // what the page was last told
  let readerLemmas = new Map()
  function readerStates(keys) {
    const states = {}
    for (const key of keys) { const state = words.list.stateOf(key); if (state) states[key] = state }
    if (dotsShown() && words.model) {
      for (const key of keys) if (!states[key] && words.model.has(key) && words.model.dotOf(key)) states[key] = 'newlemma'
    } else if (dotsShown() && readerLemmas.size) {
      const wanted = new Set(keys)
      for (const key of newLemmaKeys(readerLemmas, key => words.list.stateOf(key))) if (wanted.has(key) && !states[key]) states[key] = 'newlemma'
    }
    return states
  }
  // The page's states again (a word changed): what's new, and what has none now.
  function repaintReader() {
    if (!reader.on) return
    const next = readerStates([...pageKeys])
    const cleared = Object.keys(pageStates).filter(key => !next[key])
    pageStates = next
    reader.states(next, cleared)
  }
  const reader = createPageReader({
    onWord({ text, context }) {
      studying()
      selectTab('inspector')
      void inspector.open({ text, context, cueIndex: -1 })
    },
    async onWords(keys) {
      for (const key of keys) pageKeys.add(key)
      // The new model: the page's words resolved by the API first (their states and dots).
      if (words.model) await words.model.ensure(keys).catch(() => {})
      const states = readerStates(keys)
      Object.assign(pageStates, states)
      if (Object.keys(states).length) reader.states(states)
      if (dotsShown() && study.from && !words.model) {
        const marks = await kelma.lemmas(study.from, keys.slice(0, 6000)).catch(() => ({}))
        for (const [key, mark] of Object.entries(marks || {})) readerLemmas.set(key, mark)
        repaintReader()
      }
    },
    onActivity: studying,
    onStop: () => render()
  })
  async function startReading() {
    const tab = tabId ? await api.tabs.get(tabId).catch(() => null) : await activeTab()
    if (!tab?.id) return
    pageKeys.clear()
    pageStates = {}
    readerLemmas = new Map()
    try {
      await reader.start(tab, { lang: unspacedLanguage(languageCode(study.from)) })
      status('Tap a word on the page to look it up')
    } catch {
      const origin = (() => { try { return new URL(tab.url).origin } catch { return '' } })()
      if (!origin) return
      // Asked straight from the click, as browsers require.
      if (await requestSiteAccess([origin])) await reader.start(tab, { lang: unspacedLanguage(languageCode(study.from)) }).catch(() => {})
    }
    render()
  }
  // Kelma's player found subtitle tracks in the file: offered (and one used) at once.
  let localEmbedded = []
  api.runtime.onMessage.addListener((message, sender) => {
    if (message?.type !== 'lle-player-embedded' || sender.tab?.id !== tabId || !page?.local || track) return
    void api.tabs.get(tabId).then(tab => followTab(tab, { force: true }), () => {})
  })

  // A subtitle file dropped on the video (subtitle-overlay.js): loaded as an upload.
  api.runtime.onMessage.addListener((message, sender) => {
    if (message?.type !== 'lle-dropped-subtitles' || sender.tab?.id !== tabId || typeof message.text !== 'string') return
    const file = new File([message.text], String(message.name || 'subtitles.srt'))
    void run(() => sheet.upload(file))
  })

  // Kelma's PDF view is ready in the tab followed: reading starts there.
  api.runtime.onMessage.addListener((message, sender) => {
    if (message?.type !== 'lle-reader-ready' || sender.tab?.id !== tabId) return
    void api.tabs.get(tabId).then(tab => (page?.viewer ? startReading() : followTab(tab, { force: true })), () => {})
  })
  $('read-page').addEventListener('click', () => {
    if (reader.on && reader.tabId === tabId) { reader.stop(); render(); return }
    void startReading()
  })

  // ---- Live subtitles: written down as the video plays, on the learner's computer ----------------------
  const LIVE_MODEL = 'lle.liveModel'
  let liveState = { on: false, state: 'off' }
  const liveEngine = createLiveEngine({
    onStatus(next) {
      liveState = { ...liveState, ...next, on: next.state !== 'off' && liveState.on }
      renderLive()
    },
    onResult({ commit, partial, behind }) {
      if (!track?.live) return
      liveState.behind = behind
      const fresh = commit.filter(cue => String(cue.text || '').trim() && Number.isFinite(cue.start))
        .map(cue => ({ start: cue.start, end: Math.max(Number(cue.end) || 0, cue.start + 0.4), text: String(cue.text).trim() }))
      if (fresh.length) {
        track.cues = [...track.cues, ...fresh].sort((a, b) => a.start - b.start)
        track.cueKeys = track.cues.map(cue => textParts(cue.text, lineLanguage()).filter(part => part.word).map(part => wordKey(part.text)))
        translator.extend(track.cues)
        renderTranscript()
        overlay.append(fresh)
        repaintStates()
      }
      overlay.partial(partial && Number.isFinite(partial.start) ? { start: partial.start, text: String(partial.text || '') } : null)
      renderLive()
    }
  })
  function liveLabel() {
    const value = liveState
    if (!value.on) return ''
    if (value.state === 'error') return value.error || 'Live subtitles stopped.'
    if (value.state === 'loading') {
      if (value.phase === 'checking') return 'Checking for a graphics card…'
      if (value.phase === 'preparing') return `Preparing the speech model${value.device === 'webgpu' ? ' on the graphics card' : ''}…`
      if (value.phase === 'downloading' && value.totalMB) return `Downloading the speech model… ${Math.min(value.loadedMB || 0, value.totalMB)} of ${value.totalMB} MB (once)`
      return 'Starting the speech model…'
    }
    const behind = Number(value.behind) > 1.5 ? ` · ${Number(value.behind).toFixed(1)} s behind` : ''
    return `Listening${value.device === 'wasm' ? ' (on the processor: slower)' : ''}${behind}`
  }
  function renderLive() {
    $('subtitle-live').hidden = !page || Boolean(page.viewer || page.local)
    $('live-expected').textContent = liveQuality(study.from, videoDialect.name).text
    $('live-toggle').textContent = liveState.on ? 'Stop live subtitles' : 'Start live subtitles'
    $('live-status').textContent = liveLabel()
    if (liveState.on && track?.live) trackStatus(`Live · ${liveLabel()}${track.cues.length ? ` · ${lines()}` : ''}`, liveState.state === 'error' ? 'attention' : 'live')
  }
  async function startLive() {
    const tab = tabId ? await api.tabs.get(tabId).catch(() => null) : await activeTab()
    if (!tab || !study.from) { status('Choose the language you’re learning first.'); return }
    liveState = { on: true, state: 'loading', phase: '' }
    await setTrack({ cues: [], title: `${study.from} · live`, lang: languageCode(study.from), live: true }, tab)
    liveEngine.start({ model: $('live-accurate').checked ? 'accurate' : 'fast', language: whisperLanguage(study.from) })
    overlay.listen(true)
    renderLive()
  }
  function stopLive() {
    if (!liveState.on) return
    liveState = { ...liveState, on: false, state: 'off' }
    liveEngine.stop()
    overlay.listen(false)
    overlay.partial(null)
    if (track?.live) live()
    renderLive()
  }
  $('live-toggle').addEventListener('click', () => {
    if (liveState.on) { stopLive(); return }
    sheet.close()
    void startLive()
  })
  $('live-accurate').addEventListener('change', event => {
    void storeSet({ [LIVE_MODEL]: event.target.checked ? 'accurate' : 'fast' }).catch(() => {})
    if (liveState.on) liveEngine.start({ model: event.target.checked ? 'accurate' : 'fast', language: whisperLanguage(study.from) })
  })
  void storeGet(LIVE_MODEL).then(stored => { $('live-accurate').checked = stored[LIVE_MODEL] === 'accurate' }, () => {})

  // ---- Romanization ------------------------------------------------------------------------------
  // How words in another script sound in Latin letters: Kelma's romanization (@kelma/words: the
  // lexicon's readings and fixed rules, the same as kelma.tech's and Kelma Review's), worked out
  // here, with or without an account; offline once a language's word list is downloaded.
  const romanizerFor = from => sharedLexicon().romanizer(from, videoDialect.mode ? videoDialect.name || '' : '')
  function romanSource() {
    const words = async (list, from) => (await romanizerFor(from))?.words(list) || {}
    return { words, all: words }
  }
  // A word or phrase in Latin letters ('' when none of it reads: Latin already, or unknown), for a card's back.
  async function romanizedText(text, from) {
    const romanizer = await romanizerFor(from).catch(() => null)
    const line = romanizer?.text(String(text || ''))
    return line?.parts.some(part => part.roman) ? line.line : ''
  }
  void forgetOldRomanizations()
  const romanizer = createRomanizer({
    source: romanSource,
    onUpdate(fresh) {
      if (Object.keys(fresh).length) overlay.roman({ map: fresh })
      paintTranscriptRoman()
      inspector.refreshRoman()
    }
  })
  // The language on screen: the track's, else the one studied.
  const romanLanguage = () => languageName(track?.lang) || study.from
  const lineLanguage = () => languageCode(track?.lang) || languageCode(study.from)
  const romanMode = () => romanizationMode(romanPreference, romanLanguage())
  const romanOf = text => {
    const key = wordKey(text)
    return romanizable(key) ? romanizer.get(key) : ''
  }

  function romanFailed(err) {
    if (romanTrouble) return
    romanTrouble = true
    status(`Romanization isn’t available right now. ${err?.message || ''}`.trim())
  }

  // The lines just ahead of playback (from Kelma, the whole track at once).
  function romanizeAhead(index) {
    if (!track || romanMode() === 'off' || !romanSource()) return
    const from = Math.max(0, index)
    if (from >= romanAhead.start && from + 8 < romanAhead.end) return
    romanAhead = { start: from, end: Math.min(track.cues.length, from + 30) }
    void romanizer.request(track.cueKeys.slice(Math.max(0, from - 1), romanAhead.end).flat()).catch(romanFailed)
  }
  function romanizeTrack() {
    romanAhead = { start: -1, end: -1 }
    romanizeAhead(Math.max(0, playing))
    if (track && romanMode() !== 'off') void romanizer.request(track.cueKeys.flat(), { whole: true }).catch(romanFailed)
  }

  function renderRoman() {
    const language = romanLanguage()
    const applies = Boolean(language) && !usesLatinScript(language)
    const mode = romanMode()
    const toggle = $('toggle-roman')
    toggle.hidden = !applies || !track
    toggle.setAttribute('aria-pressed', String(mode !== 'off'))
    toggle.title = mode !== 'off' ? `Romanization is on — hide it` : `Show ${language} in Latin letters`
    $('subtitle-roman').hidden = !applies
    for (const input of document.querySelectorAll('input[name="roman-style"]')) input.checked = input.value === mode
    $('roman-note').textContent = `How ${language} sounds, in Latin letters${mode === 'romanized' ? ' — hover a word for its script.' : '.'}`
  }

  function setRomanPreference(next, { save = true } = {}) {
    romanPreference = romanizationPreference(next)
    if (save) void storeSet({ [ROMANIZATION_KEY]: romanPreference }).catch(() => {})
    // A Kelma account's romanization is kelma.tech's (on, under the words or instead, or off).
    if (save && kelma && toKelmaTransliteration(romanPreference) !== study.videoSettings?.subtitleTransliteration) void setKelmaSetting({ subtitleTransliteration: toKelmaTransliteration(romanPreference) })
    renderLanguage()
    overlay.roman({ mode: romanMode(), map: track ? romanizer.pick(track.cueKeys.flat()) : {} })
    paintTranscriptRoman({ all: true })
    render()
    romanizeTrack()
  }
  $('toggle-roman').addEventListener('click', () => {
    const on = romanMode() === 'off'
    setRomanPreference({ ...romanPreference, on })
  })
  for (const input of document.querySelectorAll('input[name="roman-style"]')) {
    input.addEventListener('change', () => {
      if (!input.checked) return
      setRomanPreference(input.value === 'off' ? { ...romanPreference, on: false } : { on: true, style: input.value })
    })
  }

  // ---- Transcript ----------------------------------------------------------------------------
  $('transcript-copy').addEventListener('click', () => {
    if (!track) return
    void navigator.clipboard.writeText(track.cues.map(cue => cue.text).join('\n')).then(() => status('Transcript copied'), () => status('The transcript couldn’t be copied'))
  })
  $('transcript-download').addEventListener('click', () => {
    if (!track) return
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([cuesToSrt(track.cues)], { type: 'application/x-subrip' }))
    link.download = `${String(tabTitle || 'subtitles').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'subtitles'}.srt`
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
  })
  function renderTranscript() {
    const list = $('transcript')
    list.replaceChildren()
    $('transcript-empty').hidden = Boolean(track)
    $('transcript-tools').hidden = !track
    if (!track) return
    const fragment = document.createDocumentFragment()
    track.cues.forEach((cue, index) => {
      const item = document.createElement('li')
      item.dataset.index = String(index)
      const time = document.createElement('button')
      time.type = 'button'
      time.className = 'time'
      time.textContent = clock(cue.start)
      time.setAttribute('aria-label', `Play from ${clock(cue.start)}`)
      const text = document.createElement('span')
      text.className = 'text'
      for (const part of textParts(cue.text, lineLanguage())) {
        if (!part.word) { text.append(part.text); continue }
        const word = document.createElement('span')
        word.className = 'tw'
        word.dataset.key = wordKey(part.text)
        word.dataset.text = part.text
        word.textContent = part.text
        text.append(word)
      }
      const roman = document.createElement('span')
      roman.className = 'roman'
      roman.dir = 'ltr'
      roman.hidden = true
      const translation = document.createElement('span')
      translation.className = 'translation'
      translation.dir = 'auto'
      translation.hidden = true
      const actions = document.createElement('span')
      actions.className = 'line-actions'
      for (const [action, icon, label] of [['mine', 'plus', 'Make a card from this line'], ['copy', 'copy', 'Copy the line']]) {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'icon-button small'
        button.dataset.action = action
        button.title = label
        button.setAttribute('aria-label', label)
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
        svg.setAttribute('class', 'ico')
        const use = document.createElementNS('http://www.w3.org/2000/svg', 'use')
        use.setAttribute('href', `#i-${icon}`)
        svg.append(use)
        button.append(svg)
        actions.append(button)
      }
      item.append(time, text, actions, roman, translation)
      fragment.append(item)
    })
    list.append(fragment)
    repaintStates()
    paintTranscriptRoman({ all: true })
    paintTranscriptTranslations()
    paintTranscriptReadings()
  }

  // Each line in Latin letters under it, once its words are romanized.
  function paintTranscriptRoman({ all = false } = {}) {
    if (!track) return
    const on = romanMode() !== 'off'
    for (const item of $('transcript').children) {
      const line = item.querySelector('.roman')
      if (!all && (!on || !line.hidden)) continue
      const text = on ? romanizeLine(textParts(track.cues[item.dataset.index]?.text, lineLanguage()), part => romanizer.lookup(wordKey(part))) : ''
      line.textContent = text
      line.hidden = !text
    }
  }

  function scrollToPlaying() {
    if ($('panel-transcript').hidden) return
    $('transcript').querySelector('li.current')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }

  function setPlaying(index) {
    if (index === playing) return
    $('transcript').querySelector('li.current')?.classList.remove('current')
    playing = index
    if (index >= 0) $('transcript').querySelector(`li[data-index="${index}"]`)?.classList.add('current')
    if (index >= 0) { romanizeAhead(index); translateAhead(index); void readAhead(index) }
    if (!$('transcript').matches(':hover')) scrollToPlaying()
  }

  function inspect(text, cueIndex) {
    overlay.pause()
    selectTab('inspector')
    void inspector.open({ text, context: track?.cues[cueIndex]?.text || '', cueIndex })
  }

  $('transcript').addEventListener('click', event => {
    const item = event.target.closest('li')
    if (!item || !track) return
    const index = Number(item.dataset.index)
    if (event.target.closest('.time')) { overlay.seek(track.cues[index].start); return }
    const action = event.target.closest('[data-action]')?.dataset.action
    if (action === 'mine') { void mineLine(index); return }
    if (action === 'copy') {
      void navigator.clipboard.writeText(track.cues[index].text).then(() => status('Line copied'), () => status('The line couldn’t be copied'))
      return
    }
    const selection = getSelection()
    const selected = String(selection?.toString() || '').trim()
    if (selected && item.contains(selection.anchorNode)) { inspect(cleanSelection(selected), index); return }
    const word = event.target.closest('.tw')
    if (!word) return
    // A word of one of the learner's phrases: the phrase.
    if (word.classList.contains('ph')) {
      const spans = [...item.querySelectorAll('.tw')]
      const at = spans.indexOf(word)
      const run = (trackPhrases()[index] || []).find(([first, last]) => at >= first && at <= last)
      if (run) {
        const joiner = unspacedLanguage(lineLanguage()) ? '' : ' '
        inspect(spans.slice(run[0], run[1] + 1).map(span => span.dataset.text).join(joiner), index)
        return
      }
    }
    inspect(word.dataset.text || word.textContent, index)
  })

  // ---- The line on the video -------------------------------------------------------------------
  const live = () => (track?.live && liveState.on ? renderLive() : trackStatus(`On the video · ${lines()}${comprehensionText()}`, 'live'))
  const overlay = createOverlayBridge({
    onMessage(message) {
      if (message.type === 'cue') setPlaying(Number.isInteger(message.index) && track?.cues[message.index] ? message.index : -1)
      else if (message.type === 'select' && track?.cues[message.index] && typeof message.text === 'string') {
        studying()
        selectTab('inspector')
        void inspector.open({ text: message.text, context: track.cues[message.index].text, cueIndex: message.index })
      } else if (message.type === 'shortcut' && typeof message.action === 'string') {
        studying()
        onShortcut(message)
      } else if (message.type === 'mine' && Number.isInteger(message.index)) {
        studying()
        void mineLine(message.index)
      } else if (message.type === 'mark' && typeof message.text === 'string') {
        studying()
        void markWord(message.text, message.state ?? null)
      } else if (message.type === 'copy' && Number.isInteger(message.index) && track?.cues[message.index]) {
        void navigator.clipboard.writeText(track.cues[message.index].text).then(() => status('Line copied'), () => {})
      } else if (message.type === 'audio-tracks' && Array.isArray(message.tracks)) {
        renderAudioTracks(message.tracks)
      } else if (message.type === 'update-last' && Number.isInteger(message.index)) {
        studying()
        void updateLastCard(message.index)
      } else if (['audio', 'audio-reset', 'listening', 'listen-error'].includes(message.type)) {
        liveEngine.fromPage(message)
      } else if (message.type === 'inspector-do' && typeof message.action === 'string') {
        // From the inspector inside the page (fullscreen).
        studying()
        inspector.act(message.action, message.value)
      } else if (message.type === 'player' && track) {
        lastPlayer = { time: Number(message.time) || 0, at: Date.now(), paused: message.paused !== false }
        if (drmVideo !== (message.drm === true)) { drmVideo = message.drm === true; renderPlayback() }
        if (drmVideo && !message.paused) void recordTab({ quiet: true })
        // A playing video is study (the timer runs).
        if (message.found && !message.paused) studying()
        if (message.found) live()
        else trackStatus(`${lines()} · waiting for the video`, 'busy')
      }
    },
    onDisconnect() {
      setPlaying(-1)
      if (track) trackStatus(`Not on the video · ${lines()}`, 'idle')
      render()
    }
  })

  async function activeTab() {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true })
    return tab || null
  }

  async function showOnVideo(tab) {
    $('site-access').hidden = true
    pendingAccess = null
    if (!track) return
    if (!tab) { trackStatus(`${lines()} · open the video’s tab to see them on it`); return }
    trackStatus('Putting the subtitles on the video…', 'busy')
    try {
      const states = trackStates()
      const splits = Object.fromEntries(track.cues.map(cue => [cue.text, splitOf(cue.text)]).filter(([, parts]) => parts))
      await overlay.show(track.cues, tab, { splits, lang: unspacedLanguage(lineLanguage()), states, lemmas: [...dottedWords(states)], phrases: trackPhrases(), options: overlayOptions(), translations: translator.all(), readings: Object.fromEntries([...readings].filter(([, parts]) => parts)), roman: { mode: romanMode(), map: romanizer.pick(track.cueKeys.flat()) } })
      live()
      // Its audio tracks, when it has several (asked a moment later: players list them once ready).
      renderAudioTracks([])
      setTimeout(() => { if (overlay.connected) overlay.audioTracks() }, 1500)
    } catch (err) {
      if (err instanceof SiteAccessError) {
        pendingAccess = { origins: err.origins, tab }
        const hosts = err.origins.map(origin => new URL(origin).hostname.replace(/^www\./, ''))
        $('site-access').textContent = `Allow Kelma on ${hosts.join(' and ')}`
        $('site-access').hidden = false
        trackStatus(`${lines()} ready · this site needs your permission`, 'attention')
      } else {
        trackStatus(`${lines()} · ${err.message}`, 'attention')
      }
    }
    render()
  }

  $('site-access').addEventListener('click', allowAccess)
  // Access to the site (or every site, when the tab's address can't be seen), asked straight from a click.
  function allowAccess() {
    if (!pendingAccess) return
    const { origins, follow, reload, all, tab: asked } = pendingAccess
    void (all ? requestAllSites() : requestSiteAccess(origins)).then(async granted => {
      if (!granted) return
      $('site-access').hidden = true
      pendingAccess = null
      sheet.close()
      // (Now its address can be seen.)
      const tab = await api.tabs.get(asked?.id ?? tabId).catch(() => null)
      if (!tab) return
      const youtube = Boolean(pageSource(tab.url)?.youtubeId)
      // A site whose player loads its own subtitles: the page script must be there from the
      // start, so the page loads again (YouTube's captions are read as they are).
      if (reload && !youtube && tab.id === tabId) {
        await api.runtime.sendMessage({ type: 'lle-sync-page-scripts' }).catch(() => {})
        trackStatus('Loading the page again so Kelma sees its subtitles…', 'busy')
        await api.tabs.reload(tab.id).catch(() => {})
        return
      }
      if (follow) void followTab(tab, { force: true })
      else void showOnVideo(tab)
    })
  }

  $('toggle-overlay').addEventListener('click', async () => {
    if (overlay.connected) { overlay.hide(); trackStatus(`Not on the video · ${lines()}`); render(); return }
    await showOnVideo(tabId ? await api.tabs.get(tabId).catch(() => null) : await activeTab())
  })

  function clearTrack() {
    stopLive()
    track = null
    clearTimeout(lemmaTimer)
    lemmaTicket++
    lemmaMarks = new Map()
    overlay.hide()
    setPlaying(-1)
    renderTranscript()
    inspector.clear()
    $('track-title').textContent = 'No subtitles yet'
    $('site-access').hidden = true
    void romanizer.setLanguage(romanLanguage())
    render()
  }

  async function setTrack(source, tab) {
    const { title, lang = '', lemmas, live: isLive = false } = source
    if (!isLive) stopLive()
    // A language in another script: a line in Latin letters under its line is its romanization (lib/both-scripts.js).
    const nonLatin = !usesLatinScript(languageName(lang) || study.from)
    const filtered = withRomanLines(playback.hideNotes && !isLive ? stripSoundNotes(source.cues) : source.cues, nonLatin)
    const cues = filtered.length ? filtered : withRomanLines(source.cues, nonLatin)
    // Each line's word keys: the line's states and romanization.
    const cueKeys = cues.map(cue => textParts(cue.text, lang || languageCode(study.from)).filter(part => part.word).map(part => wordKey(part.text)))
    track = { cues, title, lang, cueKeys, live: isLive, source: { ...source, lemmas: undefined } }
    playing = -1
    romanTrouble = false
    lemmaMarks = lemmas instanceof Map ? lemmas : new Map()
    track.lemmas = lemmaMarks
    comprehension = { pct: null, first: null }
    const sourceKey = videoDialect.sourceKey || page?.sourceKey
    if (kelma && sourceKey && !page?.local) {
      void kelma.videoComprehension(sourceKey).then(record => {
        if (Number.isFinite(record?.first)) comprehension.first = record.first
        if (overlay.connected) live()
      }, () => {})
    }
    translator.reset(cues)
    translationAhead = { start: -1, end: -1 }
    translationTrouble = false
    offset = await loadOffset()
    // The new model: the track's words resolved by the API (their lemmas, states and dots); a line written
    // without spaces split into the words it found (the lexicon's), here and on the video.
    if (words.model) {
      await words.resolve(cues.map(cue => cue.text)).catch(() => {})
      if (words.model?.partsOf) {
        rememberSplits(cues.map(cue => [cue.text, words.model.partsOf(cue.text)]))
        track.cueKeys = cues.map(cue => textParts(cue.text, lang || languageCode(study.from)).filter(part => part.word).map(part => wordKey(part.text)))
      }
    }
    scheduleLemmas(false, 300)
    await romanizer.setLanguage(romanLanguage())
    romanizer.seed(ownRomanizations(cues, word => textParts(word, lang || languageCode(study.from)).filter(part => part.word).map(part => wordKey(part.text))[0] || ''))
    $('track-title').textContent = title
    renderTranscript()
    sheet.close()
    await showOnVideo(tab)
    romanizeTrack()
    void startTranslations()
    void readAhead(0)
  }

  // ---- Finding a video's subtitles ----------------------------------------------------------------
  async function inPage(tab, func, args = [], world = 'ISOLATED') {
    if (!tab?.id) return null
    try {
      const [result] = await api.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func, args, world })
      return result?.result ?? null
    } catch { return null }
  }
  // The page's subtitle tracks, and those of players in its frames.
  const readTracks = async tab => {
    if (!tab?.id) return []
    const results = await api.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: readPageSubtitles }).catch(() => [])
    const tracks = results.sort((a, b) => a.frameId - b.frameId).flatMap(result => (Array.isArray(result?.result) ? result.result : []))
    // A streaming service's own tracks for the episode playing.
    const streaming = await inPage(tab, readStreamingTracks, [], 'MAIN')
    return [...await youtubeTracks(tab), ...tracks.slice(0, 12), ...(Array.isArray(streaming) ? streaming.slice(0, 40) : [])]
  }
  // YouTube's own captions, read in the page (written ones before automatic ones),
  // and YouTube's translation into the language studied and the learner's own.
  async function youtubeTracks(tab) {
    if (!page?.youtubeId || !/(^|\.)youtube(-nocookie)?\.com$/.test(new URL(tab.url || 'about:blank').hostname)) return []
    const found = await inPage(tab, readYouTubeCaptions, [page.youtubeId], 'MAIN')
    const list = (Array.isArray(found?.tracks) ? found.tracks : []).filter(item => item?.url)
      .sort((a, b) => Number(a.asr) - Number(b.asr))
      .map(item => ({ ...item, youtube: true, service: 'youtube' }))
    const has = code => list.some(item => languageCode(item.lang) === code)
    const translatable = new Set((found?.translations || []).map(item => languageCode(item.lang)))
    const source = list.find(item => !item.asr) || list[0]
    for (const name of [study.from, study.to]) {
      const code = languageCode(name)
      if (!source || !code || has(code) || !translatable.has(code)) continue
      list.push({ url: source.url, tlang: code, lang: code, label: `${languageName(code)} (translated by YouTube)`, youtube: true, service: 'youtube', translated: true })
    }
    return list
  }

  // A track's lines: its text or cues, or (a streaming service's) its file,
  // fetched with access to the service's file host (the sheet asks for it).
  const SUBTITLE_FILE_BYTES = 4 * 1024 * 1024
  async function fetchSubtitleText(url) {
    const response = await fetch(url, { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' })
    if (!response.ok) throw new Error(`The subtitle file couldn’t be loaded (${response.status}).`)
    if (/^(video|audio)\//i.test(response.headers.get('content-type') || '')) throw new Error('That isn’t a subtitle file.')
    const text = await response.text()
    if (text.length > SUBTITLE_FILE_BYTES) throw new Error('That subtitle file is too large.')
    return { text, url: response.url || url }
  }
  async function cuesOfTrack(item) {
    if (!item.url) return (item.text ? parseAnySubtitles(item.text) : normalizeCues(item.cues)).slice(0, 10_000)
    // YouTube's captions are fetched by the page itself (with its token and cookies).
    if (item.youtube) {
      const text = tabId ? await inPage({ id: tabId }, fetchYouTubeCaptions, [item.url, item.tlang || ''], 'MAIN') : ''
      const cues = text ? parseAnySubtitles(text).slice(0, 10_000) : []
      if (!cues.length) throw new Error('YouTube didn’t send these captions. Let the video play a moment, then try again.')
      return cues
    }
    const origin = new URL(item.url).origin
    if (!(await hasSiteAccess(origin))) {
      throw new Error(`Kelma needs access to ${new URL(origin).hostname} to read these subtitles.`)
    }
    // Text segments (DASH): fetched a few at a time, joined.
    if (Array.isArray(item.segments) && item.segments.length > 1) {
      const lists = new Array(item.segments.length)
      let next = 0
      await Promise.all(Array.from({ length: 6 }, async () => {
        while (next < item.segments.length) {
          const at = next++
          lists[at] = parseAnySubtitles((await fetchSubtitleText(item.segments[at]).catch(() => ({ text: '' }))).text)
        }
      }))
      const joined = joinCues(lists.filter(Boolean))
      if (!joined.length) throw new Error('No subtitle lines were found in that track.')
      return joined.slice(0, 10_000)
    }
    const file = await fetchSubtitleText(item.url)
    const pieces = subtitlePlaylistPieces(file.text, file.url)
    if (!pieces) return parseAnySubtitles(file.text).slice(0, 10_000)
    // An HLS subtitle playlist (Disney+): its WebVTT pieces, joined.
    const lists = []
    for (const piece of pieces.slice(0, 2000)) lists.push(parseAnySubtitles((await fetchSubtitleText(piece)).text))
    return joinCues(lists).slice(0, 10_000)
  }

  // The language the video is in, as well as Kelma can tell (a code, or '').
  async function videoLanguage(tab, tracks) {
    if (page.youtubeId) {
      const youtube = await inPage(tab, readYouTubeLanguages, [page.youtubeId], 'MAIN')
      if (youtube?.spoken) return languageCode(youtube.spoken)
      if (kelma) {
        const { spoken } = await kelma.youtubeLanguages(page.youtubeId)
        if (spoken) return languageCode(spoken)
      }
      return ''
    }
    const codes = [...new Set(tracks.map(track => languageCode(track.lang)).filter(Boolean))]
    if (codes.length === 1) return codes[0]
    // Tracks in several languages: the one that isn't the learner's own.
    const own = languageCode(browserLanguage())
    const foreign = codes.filter(code => code !== own)
    if (codes.length > 1 && foreign.length === 1) return foreign[0]
    const detected = await api.tabs.detectLanguage?.(tab.id).catch(() => '')
    return detected && detected !== 'und' ? languageCode(detected) : ''
  }

  // The video's subtitles in the language studied: saved in the Kelma library
  // (for its library item, or the page), YouTube's captions, else the page's own.
  async function findSubtitles(tab, tracks) {
    const code = languageCode(study.from)
    if (kelma && code) {
      const library = await kelma.library(study.deck).catch(() => null)
      const items = Array.isArray(library?.sources) ? library.sources : []
      const item = items.find(source => Array.isArray(source.pages) && source.pages.includes(page.page)) ||
        items.find(source => typeof source.value === 'string' && librarySourceKey(source.value) === page.sourceKey)
      const sourceKey = item ? librarySourceKey(item.value) : page.sourceKey
      const deck = deckDialect(study.deck)
      const ownDialect = Object.hasOwn(library?.sourceDialects || {}, sourceKey)
      const name = String(ownDialect ? library.sourceDialects[sourceKey] : deck.name)
      const mode = typeof library?.dialectModes?.[sourceKey] === 'boolean' ? library.dialectModes[sourceKey] : (!ownDialect && deck.mode)
      videoDialect = { name: dialectsOf(study.from).includes(name) ? name : '', mode: Boolean(name && mode && dialectsOf(study.from).includes(name)), sourceKey }
      renderDialect()
      const saved = await kelma.subtitles(sourceKey, code).catch(() => null)
      const savedCues = saved?.srt ? parseSubtitles(saved.srt) : []
      if (savedCues.length) return { cues: savedCues, title: `${study.from} · ${ORIGINS[saved.track?.source] || 'saved'}`, lang: code }
      if (page.youtubeId) {
        // YouTube's own captions from the page first (saved with the video); Kelma's server when the page can't give them.
        const direct = pickPageTrack(tracks.filter(item => item.youtube), code)
        const directCues = direct ? await cuesOfTrack(direct).catch(() => []) : []
        if (directCues.length) {
          void kelma.saveSubtitles(page.sourceKey, cuesToSrt(directCues), { language: code, source: 'youtube' }).catch(() => {})
          return { cues: directCues, title: youtubeTitle(direct), lang: code }
        }
        const youtube = await kelma.youtubeSubtitles(page.youtubeId, code).catch(() => null)
        const cues = youtube ? parseSubtitles(youtube.srt) : []
        if (cues.length) {
          void kelma.saveSubtitles(page.sourceKey, youtube.srt, { language: code, source: 'youtube' }).catch(() => {})
          return { cues, title: `${study.from} · YouTube captions${youtube.machine ? ' (translated)' : ''}`, lang: code }
        }
      }
    }
    const own = pickPageTrack(tracks, code) || (!code && tracks.length === 1 ? tracks[0] : null)
    const cues = own ? await cuesOfTrack(own).catch(() => []) : []
    if (!cues.length) return null
    const lang = languageCode(own.lang) || await detectTextLanguage(cues.slice(0, 80).map(cue => cue.text).join(' '))
    if (own.youtube) return { cues, title: youtubeTitle(own), lang }
    const service = { netflix: 'Netflix', prime: 'Prime Video', disney: 'Disney+', jellyfin: 'Jellyfin', plex: 'Plex' }[own.service]
    return { cues, title: `${languageName(lang) || own.label || 'Subtitles'} · ${service ? `from ${service}` : 'from the page'}`, lang }
  }
  const youtubeTitle = item => `${languageName(languageCode(item.lang)) || item.label} · YouTube captions${item.translated ? ' (translated)' : item.asr ? ' (automatic)' : ''}`

  // Kelma's player: a video file from this computer, in a new tab the panel follows.
  const openPlayer = () => void api.tabs.create({ url: api.runtime.getURL('player.html') })
  $('open-player').addEventListener('click', openPlayer)
  $('open-player-sheet').addEventListener('click', () => { sheet.close(); openPlayer() })

  // Kelma's PDF view shows this PDF.
  const pdfViewer = api.runtime.getURL('pdf.html')
  const viewedPdf = url => (String(url || '').startsWith(pdfViewer) ? new URL(url).searchParams.get('file') || '' : '')

  async function followTab(tab, { force = false, reloaded = false } = {}) {
    // Kelma's own pages (the panel opened as a tab) aren't studied; its PDF view is read.
    const pdf = viewedPdf(tab?.url)
    const player = isPlayerPage(tab?.url)
    if (tab?.url?.startsWith(api.runtime.getURL('')) && !pdf && !player) return
    const next = pdf ? { ...pageSource(pdf), viewer: true } : player ? playerSource(tab.url) : pageSource(tab?.url)
    if (!force && next && next.sourceKey === page?.sourceKey && tab.id === tabId && (track || !reloaded)) {
      // The same page reloaded: put the line back on its video (without subtitles yet: look again).
      if (track && !overlay.connected && tab.status === 'complete') await showOnVideo(tab)
      return
    }
    const ticket = ++following
    if (tabId !== undefined && page && track) {
      visited.delete(tabId)
      visited.set(tabId, { sourceKey: page.sourceKey, track, dialect: videoDialect })
      if (visited.size > 20) visited.delete(visited.keys().next().value)
    }
    if (force) visited.clear()
    if (reader.on && (reader.tabId !== tab?.id || next?.sourceKey !== page?.sourceKey)) reader.stop()
    page = next
    videoDialect = { name: '', mode: false, sourceKey: '' }
    if (page && (!kelma || page.local)) videoDialect = localVideoDialect(page.sourceKey)
    // The tab's sound is recorded for the tab followed only.
    if (tabAudio?.active && tabAudio.tabId !== tab?.id) tabAudio.stop()
    drmVideo = false
    tabId = tab?.id
    // The video's own title: without YouTube's unread count and site name.
    tabTitle = String(tab?.title || '').replace(/^\(\d+\+?\)\s+/, '').replace(/\s+[-–—|]\s+YouTube$/, '')
    suggested = null
    renderSuggestion()
    clearTrack()
    if (!session) return
    $('open-pdf').hidden = true
    $('open-player').hidden = Boolean(page)
    if (!page) {
      // A tab whose address Kelma can't see: no access to its site yet.
      if (tab?.id && !tab.url && !tab.pendingUrl) {
        pendingAccess = { all: true, tab, follow: true, reload: true }
        $('site-access').textContent = 'Allow Kelma on all sites'
        $('site-access').hidden = false
        $('track-title').textContent = 'Kelma can’t see this tab yet'
        trackStatus('Allow it on all sites (as asbplayer asks), or click Kelma’s toolbar button on the page', 'attention')
        return
      }
      trackStatus('Open a page with a video to study it')
      return
    }
    // A PDF: read in Kelma's view (the browser's own viewer can't be reached).
    if (page.viewer) {
      $('track-title').textContent = 'PDF'
      trackStatus('Tap words in the PDF to look them up', 'live')
      render()
      if (!reader.on || reader.tabId !== tab.id) void startReading()
      return
    }
    if (pdfAddress(tab.url)) {
      $('track-title').textContent = 'A PDF'
      trackStatus('Open it in Kelma’s view to tap its words', 'idle')
      $('open-pdf').hidden = false
      $('open-pdf').onclick = () => void api.tabs.update(tab.id, { url: `${pdfViewer}?file=${encodeURIComponent(tab.url)}` })
      return
    }
    const back = visited.get(tab.id)
    if (back?.sourceKey === next.sourceKey) {
      if (back.dialect) videoDialect = back.dialect
      await setTrack(back.track, tab)
      return
    }
    // Kelma's player: the subtitles chosen there, if any (a file has no others).
    if (page.local) {
      if (page.empty) {
        $('track-title').textContent = 'Kelma player'
        trackStatus('Open a video file in the player to study it', 'idle')
        return
      }
      $('track-title').textContent = page.name
      const chosen = await api.runtime.sendMessage({ type: 'lle-player-subtitles', tabId: tab.id }).catch(() => null)
      if (ticket !== following) return
      // The subtitles chosen for it, else those inside the file in the language studied.
      localEmbedded = Array.isArray(chosen?.embedded) ? chosen.embedded.filter(item => typeof item?.text === 'string') : []
      const inFile = !chosen?.text && (pickPageTrack(localEmbedded, languageCode(study.from)) || (localEmbedded.length === 1 ? localEmbedded[0] : null))
      const source = typeof chosen?.text === 'string' ? chosen : inFile
      const cues = source ? parseAnySubtitles(source.text).slice(0, 10_000) : []
      if (!cues.length) {
        trackStatus(localEmbedded.length ? `${localEmbedded.length} subtitle tracks in the file · choose one in Subtitles` : 'Drop its subtitle file on the video, or choose it in Subtitles', 'idle')
        return
      }
      const lang = languageCode(source.lang) || await detectTextLanguage(cues.slice(0, 80).map(cue => cue.text).join(' ')).catch(() => '')
      if (!study.from && lang) await adoptLanguage(lang, 'its subtitles')
      await setTrack({ cues, title: inFile ? `${inFile.name} · in the file` : `${String(chosen.name || 'Subtitles').replace(/\.[a-z]+$/i, '')} · your file`, lang }, tab)
      return
    }

    // The page itself must be open to Kelma first (its subtitles, its video).
    const origin = new URL(tab.url).origin
    if (!(await hasSiteAccess(origin))) {
      if (ticket !== following) return
      const host = new URL(origin).hostname.replace(/^www\./, '')
      pendingAccess = { origins: [origin], tab, follow: true, reload: true }
      $('site-access').textContent = `Allow Kelma on ${host}`
      $('site-access').hidden = false
      $('track-title').textContent = page.youtubeId ? 'YouTube' : host
      trackStatus(`Allow Kelma on ${host} to find its subtitles and show them on the video`, 'attention')
      return
    }
    trackStatus('Looking for subtitles…', 'busy')
    // A player in another site's frame: its video and subtitles need access there first.
    const frame = await videoFrame(tab.id).catch(() => null)
    if (ticket !== following) return
    if (frame?.blocked?.length) {
      pendingAccess = { origins: frame.blocked, tab, follow: true }
      const hosts = frame.blocked.map(origin => new URL(origin).hostname.replace(/^www\./, ''))
      $('site-access').textContent = `Allow Kelma on ${hosts.join(' and ')}`
      $('site-access').hidden = false
      trackStatus(`The video plays in a player from ${hosts[0]} · allow Kelma there to study it`, 'attention')
      return
    }
    if (frame?.video) void overlay.prepare(tab, frame.frameId)
    const tracks = await readTracks(tab)
    const spoken = await videoLanguage(tab, tracks).catch(() => '')
    if (ticket !== following) return
    if (spoken) suggested = { code: spoken, page: page.sourceKey }
    if (!study.from && spoken) await adoptLanguage(spoken, 'this video')
    const found = await findSubtitles(tab, tracks).catch(() => null)
    if (ticket !== following) return
    if (!study.from && found?.lang) await adoptLanguage(found.lang, 'its subtitles')
    if (found && !suggested && found.lang) suggested = { code: found.lang, page: page.sourceKey }
    renderSuggestion()
    if (found) await setTrack(found, tab)
    else if (!study.from) { trackStatus('Choose the language you’re learning to find subtitles', 'attention'); setupOpen(true) }
    else if (!frame?.video && !page.youtubeId) {
      $('track-title').textContent = 'No video here'
      trackStatus('Read this page to tap its words', 'idle')
      $('open-player').hidden = false
    }
    else trackStatus(`No ${study.from} subtitles yet · add some with Subtitles`, 'idle')
  }

  // The panel follows the tab it sits beside.
  let windowId
  void api.windows?.getCurrent?.().then(current => { windowId = current?.id }, () => {})
  api.tabs.onActivated.addListener(info => {
    if (windowId !== undefined && info.windowId !== windowId) return
    void api.tabs.get(info.tabId).then(tab => followTab(tab), () => {})
  })
  api.tabs.onUpdated.addListener((id, change, tab) => {
    if (!tab.active || (windowId !== undefined && tab.windowId !== windowId)) return
    if (change.url || change.status === 'complete') void followTab(tab, { reloaded: change.status === 'complete' })
  })
  // Back in the panel (perhaps after clicking Kelma's toolbar button on a tab).
  window.addEventListener('focus', () => { if (session) void activeTab().then(tab => followTab(tab)) })

  // ---- Making cards ---------------------------------------------------------------------------------
  // ---- A copy-protected video's line, from the tab's recorded sound (Chrome) ----
  const tabAudio = tabAudioSupported() ? createTabAudio({ onChange: () => renderPlayback() }) : null
  let drmVideo = false
  let tabAudioTrouble = ''
  async function recordTab({ quiet = false } = {}) {
    if (!tabAudio || !tabId || !drmVideo || !playback.recordTab || (tabAudio.active && tabAudio.tabId === tabId) || typeof api.tabCapture?.getMediaStreamId !== 'function') return
    try {
      await tabAudio.start(tabId)
      tabAudioTrouble = ''
      if (!quiet) status('Recording this tab’s sound: lines you hear can go on cards.')
    } catch (err) {
      tabAudioTrouble = err.message || 'The tab’s sound can’t be recorded.'
      if (!quiet) status(tabAudioTrouble)
    }
    renderPlayback()
  }
  // The picture of this moment, from what the tab shows, cut to the video.
  async function tabPicture(rect) {
    const tab = await api.tabs.get(tabId)
    const shot = await api.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 90 })
    if (!rect) return shot
    const bitmap = await createImageBitmap(await (await fetch(shot)).blob())
    const scale = rect.scale || 1
    const sx = Math.max(0, rect.left * scale)
    const sy = Math.max(0, rect.top * scale)
    const sw = Math.min(bitmap.width - sx, rect.width * scale)
    const sh = Math.min(bitmap.height - sy, rect.height * scale)
    if (!(sw > 8 && sh > 8)) return shot
    const width = Math.min(640, Math.round(sw))
    const canvas = new OffscreenCanvas(width, Math.round((sh * width) / sw))
    canvas.getContext('2d').drawImage(bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
    return new Promise(resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsDataURL(blob) })
  }
  /** A line's scene from the page; for a copy-protected video, from the tab's sound and picture. */
  async function lineScene(cue, options) {
    // Cards that don't go through Kelma's server: the line's sound is cut out of what
    // the player downloaded, here (played or not; Firefox can't record a video's sound).
    const local = !kelma || connectCards.active()
    const captured = await overlay.scene(cue.start, cue.end, local ? { ...options, tap: true } : options)
    if (local && captured?.tapAudio?.length) {
      const sound = await tappedLineAudio(captured, { decode: browserDecode }).catch(() => null)
      if (sound) return { image: captured.image, ...sound }
      // (Not decodable here: what played, as it was recorded.)
      return overlay.scene(cue.start, cue.end, { ...options, tap: false })
    }
    if (captured?.skipped !== 'protected' || !tabAudio?.active || tabAudio.tabId !== tabId) return captured
    const played = playedWindow(captured.timeline, cue.start + offset, cue.end + offset)
    // A little before and after: what the tab plays reaches the recording a moment late.
    const sound = played ? tabAudio.take(played.from - 120, played.to + 280) : null
    const image = await tabPicture(captured.rect).catch(() => '')
    if (!sound && !image) return captured
    return sound ? { image, ...sound } : { image, missing: 'the line wasn’t heard while the tab was recorded' }
  }

  const sceneNotice = captured => captured?.skipped === 'protected'
    ? (!tabAudio ? 'This video is copy-protected, so the card has no scene.'
      : playback.recordTab && tabAudioTrouble ? `This video is copy-protected. ${tabAudioTrouble}`
        : 'This video is copy-protected: turn on “Record the tab’s sound” in More, and lines you hear get their audio.')
    : captured?.skipped === 'ad' ? 'An ad was playing, so the card has no scene.'
      : captured?.missing && !captured.audio && !captured.tapAudio ? 'The line hadn’t played yet, so the card gets a picture and a generated voice.' : ''

  // What a card holds (KelmaConnect, or the learner's own sync server), for a word
  // (or a whole line) in a cue: filled in as far as the learner's sources go.
  // fill: false is asbplayer's way — the line, its media and a track's translation only;
  // the meaning is the learner's to write.
  async function cardValues({ text, meaning = '', context = '', cueIndex = -1, dialectWord = '', grammar = '', reading = '', fill = true }) {
    const cue = track?.cues[cueIndex]
    if (fill && cue && !translator.get(cueIndex)) await translator.request(cueIndex, cueIndex + 1).catch(() => {})
    const wholeLine = !context || text === context
    if (!fill) meaning = wholeLine ? '' : String(words.list.entry(words.list.headOf(text))?.meaning || '')
    // No meaning yet: the word panel's source (Kelma, OpenRouter, Yomitan or Wiktionary).
    if (fill && !wholeLine && !meaning) {
      const found = await lookups.lookup(text, context).catch(() => null)
      meaning = found?.chips?.[0] || ''
      reading ||= found?.entries?.[0]?.reading || ''
    }
    let url = page?.page || ''
    if (cue && page?.youtubeId) url = `https://www.youtube.com/watch?v=${page.youtubeId}&t=${Math.floor(cue.start + offset)}s`
    return {
      word: wholeLine ? '' : text,
      sentence: context || text,
      meaning: wholeLine ? '' : meaning,
      translation: (cue && translator.get(cueIndex)) || (wholeLine ? meaning : ''),
      reading: wholeLine || !fill ? '' : cardReading(reading || romanOf(text) || ''),
      dialect: videoDialect.name || '', dialectMode: videoDialect.mode === true,
      source: [tabTitle || page?.name || '', cue ? clock(cue.start + offset) : ''].filter(Boolean).join(' · '),
      url,
      notes: [dialectWord && `${videoDialect.mode ? `Standard ${study.from}` : videoDialect.name}: ${dialectWord}`, grammar].filter(Boolean).join('\n')
    }
  }

  async function makeCard({ text, meaning, context, cueIndex, useScene, dialectWord = '', grammar = '', reading = '', pronunciationGuide = '' }) {
    const cue = useScene ? track?.cues[cueIndex] : null
    // Kelma writes the card (Kelma account), or it is written here: by Kelma's card writer
    // on the learner's OpenRouter key, from their dictionary, or by them. Either way it
    // waits in Cards to be reviewed and edited, then added — as the Media Helper's Card Maker did.
    const writer = cardWriter()
    if (writer !== 'kelma') {
      if (!study.deck) { setupOpen(true); inspector.error('Choose a deck at the top first.'); return }
      if (connectCards.active() && !connectCards.ready()) { inspector.error('Choose a note type and what goes in its fields in Settings → Card connection first.'); return }
      const scene = cue ? lineScene(cue, { tap: false }) : null
      let values
      if (writer === 'openrouter' && openRouterWriter()) {
        values = openRouterCard({ text, meaning, context, cueIndex, dialectWord, grammar, scene, pronunciationGuide })
      } else {
        if (writer === 'openrouter') status(`Your OpenRouter key ${hasOpenRouterKey() ? (getOpenRouterKey() ? 'has no model' : 'is locked') : 'isn’t added'}: this card is filled in from ${lookups.sourceName().replace(/^Your/, 'your')}.`)
        values = cardValues({ text, meaning, context, cueIndex, dialectWord, grammar, reading, fill: writer !== 'you' })
      }
      selectTab('cards')
      const captured = await reviewCards.open({ label: text, values, scene, sceneMedia })
      const notice = captured?.missing && !captured.audio && !captured.tapAudio ? 'The line hadn’t played and its sound wasn’t downloaded yet: the card has its picture only.' : sceneNotice(captured)
      if (notice) status(notice)
      return
    }
    if (kelma) {
      if (!study.from || !study.to || !study.deck) {
        setupOpen(true)
        inspector.error('Choose a deck and its languages at the top first.')
        return
      }
      if (connectCards.active() && !connectCards.ready()) { inspector.error('Choose a note type and what goes in its fields in Settings → Card connection first.'); return }
      const scene = cue
        ? lineScene(cue, { tap: true }).then(captured => {
          const notice = sceneNotice(captured)
          if (notice) status(notice)
          return captured && !captured.error ? scenePayload(captured, { line: cue.text, word: text }) : null
        })
        : null
      inspector.status(`Making a card for “${text}” — keep watching, it’ll be in Cards.`)
      const body = {
        text, word: text, deckName: study.deck, translateFrom: study.from, translateTo: study.to,
        suggestedTranslation: meaning, pronunciationContext: context,
        // The explanation shown in the inspector (else Kelma writes one, when grammar tips are on).
        includeGrammar: study.videoSettings?.grammarTips === true || Boolean(grammar),
        ...(grammar ? { grammarExplanation: grammar } : {}),
        ...(videoDialect.name ? {
          fromDialect: videoDialect.name, dialectMode: videoDialect.mode,
          ...(dialectWord ? { dialectWord, dialectFor: text } : {}),
          // Dialect mode: the word's guide, so the card's voice says it in the dialect (as kelma.tech sends it).
          ...(videoDialect.mode ? { pronunciationGuide: pronunciationGuide || await pronunciationGuideFor({ text, context, dialect: videoDialect.name }) } : {})
        } : {})
      }
      // kelma.tech's own Card Maker writes it, as Study did (the scene follows when it's taken)
      // — when the card goes to KelmaSync, as kelma.tech adds it there.
      if (kelmaCardMaker.ready && !connectCards.active()) {
        kelmaCardMaker.make({
          text, suggestedTranslation: meaning, pronunciationContext: context, grammarExplanation: grammar,
          ...(videoDialect.name ? { fromDialect: videoDialect.name, dialectMode: videoDialect.mode, ...(dialectWord ? { dialectWord, dialectFor: text } : {}), ...(videoDialect.mode ? { pronunciationGuide: body.pronunciationGuide || '' } : {}) } : {})
        }, scene)
        inspector.status(`Making a card for “${text}” — it’s in Cards.`)
        return
      }
      // (The word goes under Make card, as kelma.tech's Card Maker does with a word tapped.)
      kelmaCards.setWord(text)
      try {
        await kelmaCards.make(text, body, scene)
        inspector.status(`Your card for “${text}” is ready in Cards.`)
      } catch (err) {
        inspector.status('')
        inspector.error(err.message || 'The card couldn’t be made.')
      }
      return
    }
  }

  // A word's state from the keyboard on the video (1–5, 0 for none).
  async function markWord(text, state) {
    if (!study.from || !wordKey(text)) return
    try {
      const done = words.setState(text, state)
      wordsChanged()
      await done
      wordsChanged()
      inspector.refresh()
    } catch (err) {
      status(err.message || 'The word’s state couldn’t be changed.')
      await words.load().catch(() => {})
      wordsChanged()
    }
  }

  // ---- Who fills cards in: Kelma, Kelma's card writer on the learner's OpenRouter key, their dictionary, or them ----
  const CARD_MODE = 'lle.cardMode' // (before: 'auto' | 'manual')
  const CARD_WRITER = 'lle.cardWriter'
  const CARD_AI = 'lle.cardAi'
  const CARD_BOTH = 'lle.cardBothSides'
  const WRITERS = ['kelma', 'openrouter', 'dictionary', 'you']
  const DEFAULT_VOICE_MODEL = 'google/gemini-2.5-flash-tts'
  const DEFAULT_VOICE = 'Kore'
  let writerChoice = null // the learner's; else the default
  let cardAi = { voiceModel: DEFAULT_VOICE_MODEL, voice: DEFAULT_VOICE, grammar: false }
  let cardBothSides = true
  const cardAiConfig = raw => ({
    voiceModel: typeof raw?.voiceModel === 'string' ? raw.voiceModel.trim() : DEFAULT_VOICE_MODEL,
    voice: typeof raw?.voice === 'string' ? raw.voice.trim() : DEFAULT_VOICE,
    grammar: raw?.grammar === true
  })
  /** The default: Kelma when signed in with it, else the learner's OpenRouter key when they have one, else their dictionary. */
  const defaultWriter = () => (kelma ? 'kelma' : hasOpenRouterKey() ? 'openrouter' : 'dictionary')
  /** Who fills cards in: the learner's choice (Kelma only with a Kelma account), else the default. */
  function cardWriter() {
    if (writerChoice === 'kelma') return kelma ? 'kelma' : defaultWriter()
    return WRITERS.includes(writerChoice) ? writerChoice : defaultWriter()
  }
  // ---- A word's voice, as Kelma's: in the dialect when it's spoken in it, with its pronunciation guide ----
  const guides = new Map()
  /** The phonetic guide for a word in a dialect (Kelma's, or Kelma's prompt on the learner's key). */
  async function pronunciationGuideFor({ text, context = '', dialect }) {
    const words = String(text || '').trim()
    if (!words || !dialect || !study.from) return ''
    const key = [study.from, dialect, words, context].join('\u0000')
    if (!guides.has(key)) {
      const job = kelma
        ? kelma.pronunciationGuide({ text: words, from: study.from, dialect, context, deck: study.deck })
        : openRouterWriter() ? pronunciationGuideAi({ token: getOpenRouterKey(), model: textModel, text: words, context, from: study.from, dialect }) : Promise.resolve('')
      guides.set(key, job.catch(() => { guides.delete(key); return '' }))
    }
    return guides.get(key)
  }
  // (Without Kelma: the learner's own speech model, the one cards are read with.)
  const speechOnKey = () => Boolean(getOpenRouterKey() && cardAi.voiceModel && cardAi.voice)
  /** The word spoken (a Blob): Kelma's voice, or the learner's speech model told as Kelma tells it; null: the browser's own. */
  async function wordAudio({ text, context = '', dialect = '', guide = '' }) {
    if (kelma) return (await kelma.pronunciationAudio({ text, from: study.from, deck: study.deck, context, dialect, pronunciationGuide: guide })).blob
    if (!speechOnKey()) return null
    const clip = await speak({ token: getOpenRouterKey(), model: cardAi.voiceModel, voice: cardAi.voice, text, language: study.from, dialect, context, pronunciationGuide: guide })
    if (!clip) return null
    return new Blob([Uint8Array.from(atob(clip.data), char => char.charCodeAt(0))], { type: clip.ext === 'wav' ? 'audio/wav' : 'audio/mpeg' })
  }

  // Kelma's writer on the key needs it unlocked, and a model.
  const openRouterWriter = () => Boolean(getOpenRouterKey() && textModel)
  // A Kelma account's decks are studied both ways as set on kelma.tech; others as set here.
  const bothSides = () => (kelma ? bothSidesForDeck(study.videoSettings, study.deck) : cardBothSides)
  function renderCardMode() {
    renderCardsMode()
    renderCardPlan()
  }
  for (const input of document.querySelectorAll('input[name="card-writer"]')) {
    input.addEventListener('change', () => {
      if (!input.checked) return
      writerChoice = input.value
      void storeSet({ [CARD_WRITER]: writerChoice }).catch(() => {})
      renderCardMode()
    })
  }
  const saveCardAi = patch => {
    cardAi = cardAiConfig({ ...cardAi, ...patch })
    void storeSet({ [CARD_AI]: cardAi }).catch(() => {})
    renderCardPlan()
  }
  $('card-voice-model').addEventListener('change', event => saveCardAi({ voiceModel: event.target.value }))
  $('card-voice').addEventListener('change', event => saveCardAi({ voice: event.target.value }))
  $('card-grammar').addEventListener('change', event => saveCardAi({ grammar: event.target.checked }))
  $('card-both').addEventListener('change', event => {
    cardBothSides = event.target.checked
    void storeSet({ [CARD_BOTH]: cardBothSides }).catch(() => {})
    renderCardPlan()
  })

  // ---- Settings → Language: romanization, each deck's dialect, transliteration on cards ----
  const CARD_TRANSLIT = 'lle.cardTransliteration'
  let cardTransliteration = true
  // (A Latin-letter reading is a transliteration; kana or pinyin from a dictionary stays.)
  const cardReading = reading => (cardTransliteration || !/^[\p{Script=Latin}\p{M}\s\d.,'’ʼ()\[\]-]+$/u.test(String(reading || '')) ? String(reading || '') : '')
  const withoutTransliteration = card => (cardTransliteration ? card : { ...card, transliteration: '', dialect_transliteration: '' })
  const ROMAN_STYLE_NAMES = { off: 'original', both: 'hybrid', romanized: 'romanized only' }
  function studiedLanguages() {
    const names = [...Object.values(study.languages || {}).map(value => value?.from), study.from].filter(Boolean)
    return [...new Map(names.map(name => [languageCode(name), name])).entries()].filter(([code]) => code)
  }
  function renderLanguage() {
    if (!planReady) return
    const style = romanPreference.on ? romanPreference.style : 'off'
    for (const input of document.querySelectorAll('input[name="lang-roman-style"]')) input.checked = input.value === style
    $('lang-roman-note').textContent = 'For the languages not written in Latin letters: as written, each word with its romanization, or romanized only. Kelma’s own romanization (dictionaries and fixed rules), the same as in Kelma Review' + (kelma ? ' and on kelma.tech (the same setting).' : '.')
    // Each language studied that isn't written in Latin letters: romanized, or not.
    const box = $('lang-roman-languages')
    const nonLatin = studiedLanguages().filter(([, name]) => !usesLatinScript(name))
    box.hidden = !romanPreference.on || !nonLatin.length
    box.replaceChildren(...nonLatin.map(([code, name]) => {
      const row = document.createElement('label')
      row.className = 'switch-row list-switch'
      const text = document.createElement('span')
      text.append(Object.assign(document.createElement('strong'), { textContent: name }))
      const input = Object.assign(document.createElement('input'), { type: 'checkbox', checked: !romanPreference.off.includes(code) })
      input.setAttribute('role', 'switch')
      input.addEventListener('change', () => setRomanPreference({ ...romanPreference, off: input.checked ? romanPreference.off.filter(item => item !== code) : [...romanPreference.off, code] }))
      row.append(text, input, Object.assign(document.createElement('span'), { className: 'switch' }))
      return row
    }))
    // Each deck whose language has dialects: its dialect, and whether its videos' subtitles are written in it.
    const decks = [...new Set([...(study.decks || []), ...Object.keys(study.languages || {}), study.deck].filter(Boolean))]
      .filter(deck => dialectsOf(deckLanguage(deck)).length)
    $('lang-dialect-empty').hidden = decks.length > 0
    $('lang-dialect-decks').replaceChildren(...decks.map(deck => {
      const language = deckLanguage(deck)
      const current = deckDialect(deck)
      const row = document.createElement('div')
      row.className = 'dialect-deck'
      const head = document.createElement('p')
      head.append(Object.assign(document.createElement('strong'), { textContent: deck }), Object.assign(document.createElement('span'), { className: 'fine', textContent: ` · ${language}` }))
      const select = document.createElement('select')
      select.setAttribute('aria-label', `Dialect for ${deck}`)
      select.append(new Option(`Standard ${language}`, ''), ...dialectsOf(language).map(name => new Option(name, name)))
      select.value = current.name
      select.addEventListener('change', () => void setDeckDialect(deck, { name: select.value }))
      const mode = document.createElement('label')
      mode.className = 'check'
      const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: current.mode, disabled: !current.name })
      box.addEventListener('change', () => void setDeckDialect(deck, { mode: box.checked }))
      mode.append(box, Object.assign(document.createElement('span'), { textContent: 'The subtitles are written in it' }))
      row.append(head, select, mode)
      return row
    }))
    // Transliteration on cards: Kelma's own cards for KelmaSync are built by Kelma.
    $('card-transliteration').checked = cardTransliteration
    $('lang-translit-note').textContent = kelma && !connectCards.active() && cardWriter() === 'kelma'
      ? 'How the word sounds in Latin letters, on the back of cards made here. Kelma adds its own cards to KelmaSync with it, as kelma.tech does.'
      : 'How the word sounds in Latin letters, on the back of the card (blurred until tapped).'
    const dialects = decks.map(deck => [deck, deckDialect(deck)]).filter(([, value]) => value.name)
    $('language-summary').textContent = [
      `Romanization: ${ROMAN_STYLE_NAMES[style]}`,
      dialects.length ? `Dialect: ${dialects.map(([deck, value]) => `${value.name} for ${deck}`).slice(0, 2).join(', ')}` : decks.length ? 'Dialect: standard' : ''
    ].filter(Boolean).join(' · ')
  }
  // ---- Settings → Your words (Kelma accounts): kelma.tech's Auto Meaning, Auto Card Link (a word's forms are
  // always the lexicon's) ----
  const WORD_SETTINGS = { 'words-auto-meaning': 'autoTranslate', 'words-auto-link': 'autoCardLink' }
  function renderWordSettings() {
    $('words-row').hidden = !kelma
    if (!kelma) return
    const settings = study.videoSettings || {}
    // (Kelma's defaults: on.)
    for (const [id, key] of Object.entries(WORD_SETTINGS)) $(id).checked = settings[key] !== false
    const on = name => settings[name] !== false
    $('words-summary').textContent = [
      on('autoTranslate') ? 'Meanings filled in' : 'No meanings',
      on('autoCardLink') ? 'card words linked' : 'card words not linked'
    ].join(' · ').replace(/^./, letter => letter.toUpperCase())
  }
  for (const [id, key] of Object.entries(WORD_SETTINGS)) {
    $(id).addEventListener('change', async event => {
      const on = event.target.checked
      $('words-error').hidden = true
      if (!(await setKelmaSetting({ [key]: on }))) {
        $('words-error').textContent = 'Not saved. Check your connection and try again.'
        $('words-error').hidden = false
      }
      renderWordSettings()
    })
  }

  for (const input of document.querySelectorAll('input[name="lang-roman-style"]')) {
    input.addEventListener('change', () => {
      if (!input.checked) return
      setRomanPreference(input.value === 'off' ? { ...romanPreference, on: false } : { ...romanPreference, on: true, style: input.value })
    })
  }
  $('card-transliteration').addEventListener('change', event => {
    cardTransliteration = event.target.checked
    void storeSet({ [CARD_TRANSLIT]: cardTransliteration }).catch(() => {})
    renderLanguage()
  })

  // Where a card made from a line comes from (its source and a link back to the moment).
  function cardOrigin(cue) {
    let url = page?.page || ''
    if (cue && page?.youtubeId) url = `https://www.youtube.com/watch?v=${page.youtubeId}&t=${Math.floor(cue.start + offset)}s`
    return { source: [tabTitle || page?.name || '', cue ? clock(cue.start + offset) : ''].filter(Boolean).join(' · '), url }
  }

  // ---- Kelma's card writer on the learner's OpenRouter key ----
  // The card Kelma writes, here: Kelma's own prompt for the word and its meaning, three
  // example sentences each way, forms, IPA and transliteration; the line first among
  // the sentences, with its translation and its own sound (as a card made with the
  // scene); the word's human recording from Wikimedia, else a voice; the meaning and
  // sentences read aloud; a picture from Wikimedia Commons (the scene's frame kept for
  // the back); grammar when asked for. Values to review and edit, with the card and its files.
  async function openRouterCard({ text, meaning = '', context = '', cueIndex = -1, dialectWord = '', grammar = '', scene = null, dialect = null, pronunciationGuide = '' }) {
    const token = getOpenRouterKey()
    const model = textModel
    const { from, to } = study
    const cue = track?.cues[cueIndex]
    const line = cue && context && context !== text ? String(context).replace(/\s+/g, ' ').trim() : ''
    const dialectName = dialect ? dialect.dialect || '' : videoDialect.name || ''
    const studied = (dialect ? dialect.mode : videoDialect.mode) && dialectName ? dialectName : ''
    const content = await writeCardContent({ token, model, text, from, to, sourceDialect: studied, suggestedTranslation: meaning })
    let english = content.engSentences
    let foreign = content.nonEngSentences
    let lineTranslation = ''
    if (line) {
      lineTranslation = translator.get(cueIndex) || (await translateLines({ token, model, lines: [line], from, to }).catch(() => ['']))[0] || ''
      foreign = [line, ...foreign].slice(0, 4)
      english = [lineTranslation, ...english].slice(0, 4)
    }
    const englishWord = String(meaning || content.englishWord).trim()
    const voiced = Boolean(cardAi.voiceModel && cardAi.voice)
    // As Kelma voices a card: its language (the meaning in the learner's), the dialect when
    // the card studies it, the word with its line and its guide (written for it in the dialect).
    const guide = studied ? (dialect?.guide || pronunciationGuide || await pronunciationGuideFor({ text: content.nonEnglishWord, context: line, dialect: studied })) : ''
    const speech = (words, how = {}) => (voiced && words ? speak({ token, model: cardAi.voiceModel, voice: cardAi.voice, text: words, language: from, dialect: studied, ...how }).catch(() => null) : Promise.resolve(null))
    const [captured, recording, photo, grammarText, frontWord, ...sentenceSpeech] = await Promise.all([
      scene ? Promise.resolve(scene).catch(() => null) : Promise.resolve(null),
      wikimediaPronunciation({ text: content.nonEnglishWord, language: from, dialect: studied, toWav: decodeToWav }).catch(() => null),
      wikimediaPhoto({ query: englishWord }).catch(() => null),
      grammar ? Promise.resolve(grammar) : cardAi.grammar ? grammarTip({ token, model, text: content.nonEnglishWord, from, to, dialect: studied }).catch(() => '') : Promise.resolve(''),
      speech(englishWord, { language: to, dialect: '' }),
      ...foreign.map((sentence, index) => (index === 0 && line ? Promise.resolve(null) : speech(sentence)))
    ])
    const media = sceneMedia(captured)
    const backWord = recording ? { data: recording.data, ext: 'wav' } : await speech(content.nonEnglishWord, { context: line, pronunciationGuide: guide })
    const frame = media.picture || null
    const card = {
      english_word: englishWord,
      non_english_word: content.nonEnglishWord,
      english_sentences: english,
      non_english_sentences: foreign,
      forms: content.forms,
      ipa: content.ipa,
      transliteration: cardTransliteration ? await romanizedText(content.nonEnglishWord, from) : '',
      dialect_word: dialectWord || '',
      dialect: dialectName,
      dialect_primary: Boolean(studied),
      pronunciation_guide: guide,
      grammar_explanation: grammarText || '',
      image_source: photo ? 'library' : frame ? 'scene' : '',
      image_attribution: photo?.attribution || null,
      audio_attributions: recording ? [{ side: 'back', ...recording.source }] : [],
      writer: 'openrouter'
    }
    const files = {
      frontWord, backWord,
      sentences: foreign.map((_, index) => (index === 0 && line ? media.audio || null : sentenceSpeech[index] || null)),
      image: photo || frame,
      sceneFrame: photo ? frame : null
    }
    return {
      word: card.non_english_word, sentence: line || foreign[0] || '', meaning: englishWord, translation: lineTranslation || english[0] || '',
      reading: [card.transliteration, card.ipa && `[${card.ipa}]`].filter(Boolean).join(' '), notes: grammarText || '',
      ...cardOrigin(cue), origin: { text, context, cueIndex, meaning, writer: 'openrouter' }, card, files
    }
  }

  // Kelma's card's files, downloaded (to add it to Kelma Review or Anki, as Kelma adds it to KelmaSync).
  const FILE_TYPES = { 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/ogg': 'ogg', 'video/mp4': 'mp4', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
  async function kelmaCardFiles(card) {
    const get = async (url, fallback) => {
      if (!url || !/^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)[:/])/.test(url)) return null
      try {
        const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(30_000) })
        if (!response.ok) return null
        const bytes = new Uint8Array(await response.arrayBuffer())
        if (!bytes.byteLength || bytes.byteLength > 20 * 1024 * 1024) return null
        return { data: encode(bytes), ext: FILE_TYPES[String(response.headers.get('content-type') || '').split(';')[0].trim()] || fallback }
      } catch {
        return null
      }
    }
    const audio = card.audio || {}
    const [frontWord, backWord, sceneVideo, scenePoster, image, ...sentences] = await Promise.all([
      get(audio.frontWordUrl, 'mp3'), get(audio.backWordUrl, 'mp3'), get(audio.sceneVideoUrl, 'mp4'), get(audio.sceneVideoPosterUrl, 'jpg'),
      card.img_url && card.has_image !== false ? get(card.img_url, 'jpg') : null,
      ...(Array.isArray(audio.sentenceUrls) ? audio.sentenceUrls : []).map(url => get(url, 'mp3'))
    ])
    return { frontWord, backWord, sentences, sceneVideo, scenePoster, image: image ? { ...image, ext: 'jpg' } : null }
  }
  // A note type's picture and audio from a card's files: its picture, the line's (or the word's) sound.
  function fieldsMedia(files) {
    const media = {}
    if (files.image) media.picture = files.image
    const sound = files.sentences?.[0] || files.backWord
    if (sound) media.audio = sound
    return media
  }

  // A card added from here (not by Kelma) still tracks its word in Kelma, as Kelma's do.
  function linkKelmaWord(card, cardId) {
    const word = String(card?.non_english_word || '').trim()
    if (!kelma || !cardId || !word || !study.videoSettings?.autoCardLink || !study.from || !study.to) return
    const linked = { words: [{ form: word }], status: 'new', rootText: word, cardId: String(cardId) }
    addedWords({ ...linked, pending: false })
    // Linked: the forms Kelma adds with the word get their colour too (now, or once written).
    void kelma.linkCardWord(word, String(cardId), { from: study.from, to: study.to, deck: study.deck, videoSettings: study.videoSettings })
      .then(data => addedWords({
        ...linked, pending: Boolean(data?.formsPending || data?.meaningPending),
        words: [...linked.words, ...(Array.isArray(data?.addedWords) ? data.addedWords.filter(item => item?.form) : [])]
      }), () => {})
  }
  // Without a Kelma account: the card's word, and the form tapped on the video, are the learner's new words.
  function addedLocalCard(card) {
    if (kelma) return
    const word = String(card?.non_english_word || '').trim()
    const tapped = String(card?.values?.origin?.text || '').trim()
    if (!card?.wordCard || !word) return
    addedWords({ words: [{ form: word }, ...(tapped && wordKey(tapped) !== wordKey(word) ? [{ form: tapped }] : [])], status: 'new', rootText: word, cardId: card.noteId || '', noteId: card.noteId || '' })
  }

  // Kelma's card into Kelma Review or Anki: as Kelma's card, or into the learner's note type.
  async function addKelmaCardToConnect(kelmaCard) {
    const card = withoutTransliteration(kelmaCard)
    const files = await kelmaCardFiles(card)
    if (connectCards.format() === 'kelma') return connectCards.addKelmaCard(card, files, { bothSides: bothSides() })
    const values = {
      word: card.non_english_word, sentence: card.non_english_sentences?.[0] || '', meaning: card.english_word, translation: card.english_sentences?.[0] || '',
      reading: [card.transliteration, card.ipa && `[${card.ipa}]`].filter(Boolean).join(' '), notes: card.grammar_explanation || '', ...cardOrigin(null)
    }
    const noteId = await connectCards.addNow(values, null, fieldsMedia(files))
    const [cardId] = await connectCards.cardsOf(noteId).catch(() => [])
    return { noteId, cardId: cardId ?? null }
  }

  // ---- Settings → Your cards: who fills them in, where they go, what's on them ----
  // (Kelma's cards are the measure: kelma.tech's Card Maker writes all of these.)
  const PLAN_PARTS = [
    ['meaning', 'Meaning'], ['line', 'The line, its sound and picture'], ['translation', 'The line’s translation'],
    ['examples', 'More example sentences'], ['wordAudio', 'The word’s audio'], ['picture', 'A picture of the word'],
    ['forms', 'Forms'], ['pronunciation', 'Pronunciation'], ['grammar', 'Grammar']
  ]
  let planReady = false
  function cardPlan() {
    const connect = connectCards.active()
    const writer = cardWriter()
    const keyReady = openRouterWriter()
    const writes = writer === 'openrouter' && keyReady
    const translates = Boolean(kelma) || keyReady
    const reads = (Boolean(study.from) && !usesLatinScript(study.from) && translates) || lookups.source() === 'yomitan'
    const dictionary = lookups.sourceName().replace(/^Your/, 'your')
    const has = {}
    const notes = {}
    const labels = {}
    if (writer === 'kelma' || writes) {
      for (const [part] of PLAN_PARTS) has[part] = 'on'
      if (writer === 'kelma' && study.videoSettings?.grammarTips !== true) delete has.grammar
      if (writes) {
        if (!cardAi.grammar) delete has.grammar
        if (!(cardAi.voiceModel && cardAi.voice)) { has.wordAudio = 'some'; notes.wordAudio = 'when Wikimedia has a recording' }
        notes.picture = 'from Wikimedia Commons'
      }
    } else {
      Object.assign(has, { meaning: 'on', line: 'on', translation: writer !== 'you' && translates ? 'on' : 'some', examples: 'off', wordAudio: 'off', picture: 'off', forms: 'off', pronunciation: writer !== 'you' && reads ? 'on' : 'off' })
      notes.meaning = writer === 'you' ? 'you write it' : `from ${dictionary}`
      if (has.translation === 'some') notes.translation = 'with subtitles in your language'
      if (has.pronunciation === 'on') labels.pronunciation = 'Reading'
    }
    const writerTitle = writer === 'kelma' ? 'Written by Kelma' : writer === 'openrouter' ? (writes ? 'Written with your OpenRouter key' : `Filled in from ${dictionary} for now`)
      : writer === 'you' ? 'You fill them in' : `Filled in from ${dictionary}`
    const own = session?.server && session.server !== DEFAULT_SERVER
    let host = ''
    try { host = own ? new URL(session.server).host : '' } catch {}
    const destination = connect ? 'Added to Kelma Review or Anki on this computer'
      : own ? `Added to your KelmaSync server · ${host}` : 'Added to KelmaSync · Kelma Review syncs them'
    let hint = ''
    let action = null
    if (writer === 'openrouter' && !keyReady) {
      hint = hasOpenRouterKey() ? (getOpenRouterKey() ? 'Choose a model for your OpenRouter key to have it write your cards.' : 'Unlock your OpenRouter key to have it write your cards.') : 'Add your OpenRouter key to have it write your cards.'
      action = { label: 'Your OpenRouter key', page: 'key' }
    } else if (Object.values(has).includes('off')) {
      if (kelma) { hint = 'Kelma writes complete cards.'; action = { label: 'Have Kelma write them', run: () => chooseWriter('kelma') } }
      else if (hasOpenRouterKey()) { hint = 'Your OpenRouter key writes complete cards, as Kelma does.'; action = { label: 'Have your key write them', run: () => chooseWriter('openrouter') } }
      else hint = 'Kelma (with a Kelma account) or your own OpenRouter key writes complete cards.'
    }
    return { writer, writerTitle, destination, has, notes, labels, hint, action, own, host, translates, reads, keyReady }
  }
  function chooseWriter(writer) {
    writerChoice = writer
    void storeSet({ [CARD_WRITER]: writer }).catch(() => {})
    renderCardMode()
  }
  const svgIcon = (name, className = 'ico') => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('class', className)
    svg.setAttribute('aria-hidden', 'true')
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use')
    use.setAttribute('href', `#i-${name}`)
    svg.append(use)
    return svg
  }
  const node = (tag, className, text) => {
    const item = document.createElement(tag)
    if (className) item.className = className
    if (text !== undefined) item.textContent = text
    return item
  }
  function paintPlan(box, plan, { linked }) {
    box.replaceChildren()
    const head = node(linked ? 'button' : 'div', 'plan-head')
    if (linked) { head.type = 'button'; head.dataset.page = 'cards' }
    const mark = node('span', `step-icon${plan.writer === 'kelma' || (plan.writer === 'openrouter' && plan.keyReady) ? '' : ' plain'}`)
    mark.append(svgIcon(plan.writer === 'kelma' ? 'book' : plan.writer === 'openrouter' ? 'key' : plan.writer === 'you' ? 'pencil' : 'globe'))
    const text = node('span', 'plan-text')
    text.append(node('strong', 'plan-writer', plan.writerTitle), node('span', 'plan-destination', plan.destination))
    head.append(mark, text)
    if (linked) head.append(svgIcon('chevron', 'ico go'))
    const list = node('ul', 'plan-parts')
    list.setAttribute('aria-label', 'On your cards')
    const missing = []
    for (const [part, label] of PLAN_PARTS) {
      const state = plan.has[part]
      if (!state) continue
      const name = plan.labels[part] || label
      if (state === 'off') { missing.push(name.charAt(0).toLowerCase() + name.slice(1)); continue }
      const item = node('li', `part ${state}`)
      const words = node('span', 'part-text', name)
      if (plan.notes[part]) words.append(node('span', 'part-note', ` · ${plan.notes[part]}`))
      item.append(svgIcon(state === 'on' ? 'check' : 'warning'), words)
      list.append(item)
    }
    box.append(head, list)
    if (missing.length) box.append(node('p', 'plan-missing', `Not on them: ${missing.join(', ')}.`))
    if (plan.hint) {
      const hint = node('p', 'plan-hint', plan.hint)
      if (!linked && plan.action) {
        const go = node('button', 'link small', plan.action.label)
        go.type = 'button'
        if (plan.action.page) go.dataset.page = plan.action.page
        else go.addEventListener('click', plan.action.run)
        hint.append(go)
      }
      box.append(hint)
    }
  }
  function renderCardPlan() {
    if (!planReady) return
    const plan = cardPlan()
    paintPlan($('card-plan'), plan, { linked: true })
    paintPlan($('card-plan-detail'), plan, { linked: false })
    $('destination-sync-title').textContent = plan.own ? 'Your KelmaSync server' : 'KelmaSync'
    $('destination-sync-note').textContent = !session?.token ? 'Sign in to it below to use it.' : plan.own ? plan.host : kelma ? 'Kelma adds your cards; Kelma Review and kelma.tech sync them.' : 'Kelma Review syncs them.'
    const reach = connectCards.reachable()
    const where = connectCards.active()
      ? `Kelma Review or Anki on this computer · ${reach === true ? (connectCards.format() === 'kelma' ? 'Kelma’s card' : 'your note type') : reach ? 'not answering' : 'not checked yet'}`
      : plan.own ? `Your KelmaSync server · ${plan.host}` : kelma ? 'KelmaSync · Kelma account' : 'KelmaSync'
    $('connection-summary').textContent = where
    $('cards-connection-summary').textContent = where
    // Who fills them in: Kelma only with a Kelma account; the key's writer with its audio and grammar.
    $('writer-kelma-option').hidden = !kelma
    for (const input of document.querySelectorAll('input[name="card-writer"]')) input.checked = input.value === plan.writer
    $('card-mode-note').textContent = `Meaning from ${lookups.sourceName().replace(/^Your/, 'your')}${plan.translates ? ', the line’s translation' : ''}${plan.reads ? ', the reading' : ''}; the line with its sound and picture.`
    $('writer-openrouter-settings').hidden = plan.writer !== 'openrouter'
    const keyNote = $('writer-openrouter-status')
    keyNote.hidden = plan.keyReady
    keyNote.textContent = plan.keyReady ? '' : `${plan.hint} Until then, cards are filled in from your dictionary.`
    if (document.activeElement !== $('card-voice-model')) $('card-voice-model').value = cardAi.voiceModel
    if (document.activeElement !== $('card-voice')) $('card-voice').value = cardAi.voice
    $('card-grammar').checked = cardAi.grammar
    $('writer-openrouter-summary').textContent = [cardAi.voiceModel && cardAi.voice ? `${cardAi.voice} · ${cardAi.voiceModel.replace(/^[^/]+\//, '')}` : 'No voice', cardAi.grammar ? 'grammar' : ''].filter(Boolean).join(' · ')
    // Both directions: a Kelma account's deck as set on kelma.tech.
    $('card-both').checked = bothSides()
    $('card-both').disabled = Boolean(kelma)
    $('card-both-note').textContent = kelma ? `As set for ${study.deck || 'this deck'} on kelma.tech: ${bothSides() ? 'the reverse card too' : 'one way'}.` : 'Also the reverse card: from the meaning to the word.'
  }

  // Ctrl Shift U (asbplayer's Update last card): the line, its picture and audio on
  // the card added last — one Yomitan just made, say. KelmaConnect only.
  async function updateLastCard(index) {
    const cue = track?.cues[index]
    if (!cue) return
    if (!connectCards.active()) { status('Update last card works with Kelma Review or Anki on this computer: choose it in Settings → Card connection.'); return }
    status('Updating the card added last…')
    try {
      const text = cue.text.replace(/\s+/g, ' ').trim()
      const [captured, values] = await Promise.all([lineScene(cue, { tap: false }), cardValues({ text, context: text, cueIndex: index })])
      const { word } = await connectCards.updateLast(values, captured)
      status(`The card added last${word ? ` (“${word}”)` : ''} has this line now.`)
    } catch (err) {
      status(err.message || 'The card couldn’t be updated.')
    }
  }

  // A card from a whole line (asbplayer's sentence mining): from the line on the
  // video, a shortcut, or the transcript. With the scene, as a word's card.
  async function mineLine(index) {
    const cue = track?.cues[index]
    if (!cue) return
    const text = cue.text.replace(/\s+/g, ' ').trim()
    // Kelma makes it while the video goes on: Cards shows it being made.
    if (kelma && study.from && study.to && study.deck) selectTab('cards')
    await makeCard({ text, meaning: translator.get(index) || '', context: text, cueIndex: index, useScene: overlay.connected })
  }

  const editor = createCardEditor({ account, getStudy: () => study, getOpenRouterKey, openKeySettings, run, status })
  const lookups = createLookup({
    kelma: () => kelma,
    study: () => study,
    words: () => words,
    openRouterSuggest,
    openRouter: async () => ({ token: getOpenRouterKey(), model: (await storeGet(TEXT_MODEL))[TEXT_MODEL] || textModel }),
    openRouterReady: () => Boolean(getOpenRouterKey() && textModel),
    onRender: () => renderCardPlan()
  })
  const inspector = createInspector({
    lookup: (word, context) => lookups.lookup(word, context, { dialect: videoDialect.mode ? videoDialect.name : '' }),
    voice: {
      available: () => Boolean(kelma) || speechOnKey(),
      audio: request => wordAudio(request),
      guide: request => pronunciationGuideFor(request)
    },
    // Without Kelma: the word's dialect (or standard) form from the learner's OpenRouter key, with Kelma's prompts.
    localDialectWord: ({ text, from, dialect, toStandard }) => (openRouterWriter() ? dialectWordOnKey({ token: getOpenRouterKey(), model: textModel, text, from, dialect, toStandard }) : Promise.resolve('')),
    localVoice: lookups,
    words: () => words,
    study: () => study,
    kelma: () => kelma,
    sceneAvailable: cueIndex => overlay.connected && cueIndex >= 0,
    romanOf,
    wantRoman: text => {
      const key = wordKey(text)
      if (romanizable(key)) void romanizer.request([key]).catch(() => {})
    },
    onStates: wordsChanged,
    onChange: view => overlay.inspector(view),
    dialect: () => videoDialect,
    onGrammarSetting: on => void setKelmaSetting({ grammarTips: on }),
    onMakeCard: makeCard,
    onLinkCard: word => void cardLinker?.open(word)
  })
  cardLinker = createCardLinker({
    kelma: () => kelma,
    study: () => study,
    words: () => words,
    onWords: () => { wordsChanged(); inspector.refresh() },
    notice: text => status(text)
  })
  // ---- Kelma's Card Maker: kelma.tech's own in the panel, else the same here ----
  const wordsReload = () => void words.load().catch(() => {}).then(() => { wordsChanged(); inspector.refresh() })
  // A card was added: its word (and the forms that came with it) new at once, on the
  // video, in the transcript and the word panel; the new-lemma dots follow (a word
  // with a state, and every word of its lemma, has none), as kelma.tech's applyAddedWords.
  function addedWords(payload) {
    if (!payload || !words?.applyAdded) return
    void Promise.resolve(words.applyAdded(payload.words || [], { status: payload.status || 'new', rootText: payload.rootText || '', cardId: payload.cardId || '', noteId: payload.noteId || '' }))
      .then(() => { wordsChanged(); inspector.refresh() }, () => {})
    // Kelma writes the word's forms and meaning after linking it (Auto Forms, Auto
    // Meaning): read once they're there. (kelma.tech's own page doesn't say: always.)
    if (kelma && (payload.pending ?? true)) wordsSoon()
  }
  const cardsBadge = (count, message) => {
    $('cards-badge').textContent = String(count)
    $('cards-badge').hidden = !count
    if (message) status(message)
  }
  const kelmaCardMaker = createKelmaCardMaker({ onReady: () => renderCardsMode(), onAddedWords: addedWords })
  // The deck and languages studied, for kelma.tech's Card Maker.
  function cardMakerSettings() {
    if (!kelma) return
    kelmaCardMaker.settings({ deck: study.deck, from: study.from, to: study.to, dialect: videoDialect.name || '', dialectMode: videoDialect.mode === true })
    kelmaCards?.relabel()
    reviewCards?.render()
  }
  // What /post_card takes for a word (typed, or made again).
  const typedCard = text => ({
    text, word: text, deckName: study.deck, translateFrom: study.from, translateTo: study.to,
    includeGrammar: study.videoSettings?.grammarTips === true,
    ...(videoDialect.name ? { fromDialect: videoDialect.name, dialectMode: videoDialect.mode } : {})
  })
  // Whether the account's KelmaSync is set up (else Accept saves cards to the deck, for later).
  let kelmaSync = true
  const kelmaCards = createKelmaCards({
    root: $('card-maker-kelma'),
    kelma: () => kelma,
    study: () => study,
    syncAvailable: () => kelmaSync,
    dialect: () => videoDialect,
    // Kelma Review or Anki on this computer: Kelma's card goes there, as Kelma adds it to KelmaSync.
    connect: () => connectCards.active(),
    addToConnect: card => addKelmaCardToConnect(card),
    onCount: cardsBadge,
    onAddedWords: addedWords,
    // Kelma's suggestions for a word typed in (in the video's dialect, when it's studied directly).
    chips: word => (kelma && study.from && study.to
      ? kelma.translations(word, { from: study.from, to: study.to, deck: study.deck, dialect: videoDialect.mode ? videoDialect.name : '' })
      : Promise.resolve([])),
    typedCard
  })

  // ---- Cards through KelmaConnect or AnkiConnect (Kelma Review or Anki on this computer) ----
  const connectCards = createConnectCards({
    getStudy: () => study,
    status,
    // The cards were read again (or one was added): the words' colours follow.
    onWords: () => { if (connectCards.active() && !kelma) void words.load().then(() => { wordsChanged(); inspector.refresh() }, () => {}) },
    onChange: () => { renderCardsMode(); renderCardPlan(); void refreshDecks(); if (!kelma) void loadWords() }
  })
  // Which Card Maker the Cards tab shows: kelma.tech's (Kelma accounts, once it's
  // there), the panel's with Kelma's cards, or the panel's with the learner's own.
  function renderCardsMode() {
    // Kelma's cards (in kelma.tech's own Card Maker when they go to KelmaSync), or the panel's own.
    const local = cardWriter() !== 'kelma'
    const embedded = !local && !connectCards.active() && kelmaCardMaker.ready
    $('card-maker-frame').hidden = !embedded
    $('card-maker-kelma').hidden = local || embedded
    $('card-maker-local').hidden = !local
    $('write-card').hidden = Boolean(kelma) || connectCards.active()
  }

  // ---- Cards to review (without Kelma's card writer): filled in, edited, then added ----
  const reviewCards = createReviewCards({
    root: $('card-maker-local'),
    study: () => study,
    // Added as Kelma adds a card (its note, its files, the reverse card), or into the learner's own note type.
    add: async (values, captured, card) => {
      if (connectCards.active()) {
        if (connectCards.format() === 'kelma') {
          const added = await connectCards.addKelmaCard(withoutTransliteration(card), card.files || {}, { bothSides: bothSides() })
          linkKelmaWord(card, added.cardId)
          return { noteId: added.noteId }
        }
        return { noteId: await connectCards.addNow(values, captured, card.files ? fieldsMedia(card.files) : undefined) }
      }
      const saved = await editor.saveKelmaCard({ card: withoutTransliteration(card), files: card.files || {}, bothSides: bothSides() })
      linkKelmaWord(card, saved.cardIds[0])
      // (Its note in KelmaSync: the word links to it, for the words worked out here.)
      return { noteId: saved.noteGuid }
    },
    addLabel: () => (connectCards.active() ? 'Adding to Kelma Review or Anki' : 'Uploading to KelmaSync'),
    addedTitle: () => (connectCards.active() ? 'Card added!' : 'Card uploaded!'),
    failedTitle: () => (connectCards.active() ? 'Couldn’t add the card' : 'Upload failed'),
    // This card's dialect: its pronunciation guide from the learner's OpenRouter key; the browser's voice.
    dialect: { kelma: () => kelma, guide: request => openRouterGuide(request), localVoice: { speak: text => lookups.speak(text) }, source: () => (videoDialect.name ? { dialect: videoDialect.name, mode: videoDialect.mode === true } : null) },
    // Redo: filled in again from the learner's sources (the scene stays).
    redo: values => ({
      values: values.origin?.writer === 'openrouter' && openRouterWriter()
        ? openRouterCard({ ...values.origin, scene: null })
        : cardValues({ text: values.word || values.sentence, context: values.word ? values.sentence : values.sentence, cueIndex: values.cueIndex ?? -1, fill: true }).then(next => ({ ...values, ...next }))
    }),
    makeTyped: (word, choice) => ({
      label: word,
      values: cardWriter() === 'openrouter' && openRouterWriter() ? openRouterCard({ text: word, dialect: choice?.dialect ? choice : null }) : typedValues(word, choice)
    }),
    chips: word => lookups.lookup(word, '').then(found => found.chips || [], () => []),
    // KelmaConnect: the card added last (one Yomitan made, say), the app's own Add
    // screen; and for one added, open it there or take it out.
    extras: (card, queue, { values, drop }) => {
      if (!connectCards.active()) return []
      if (queue === 'inserted') {
        return card.noteId ? [
          { label: 'Open in Kelma Review or Anki', run: () => connectCards.open(card.noteId).catch(err => status(err.message)) },
          { label: 'Remove from the deck', run: async () => { try { await connectCards.remove(card.noteId); drop(); status('Removed from your deck.') } catch (err) { status(err.message) } } }
        ] : []
      }
      return [
        { label: 'Update last card', run: async () => { try { const { word } = await connectCards.updateLast(values(), card.captured); drop(); status(`The card added last${word ? ` (“${word}”)` : ''} has this line now.`) } catch (err) { status(err.message) } } },
        { label: 'Open Add screen', run: async () => { try { if (connectCards.format() === 'kelma') await connectCards.openKelmaAddScreen(card, card.files || {}); else await connectCards.openAddScreen(values(), card.captured); status('The Add screen has the card: finish it there.') } catch (err) { status(err.message) } } }
      ]
    },
    onCount: count => cardsBadge(count),
    // Its word now has a card: coloured as new.
    onAdded: card => addedLocalCard(card)
  })
  // A word typed in the Card Maker (no line): its meaning and reading from the learner's
  // sources, in this card's dialect when one is chosen (asked of the learner's OpenRouter key).
  async function typedValues(word, { dialect = '', mode = false, guide = '' } = {}) {
    const fill = cardWriter() !== 'you'
    const found = fill ? await lookups.lookup(word, '', { dialect }).catch(() => null) : null
    const notes = [dialect && `${dialect}${mode ? ' (studied directly)' : ''}`, mode && guide ? `Pronunciation guide: ${guide}` : ''].filter(Boolean).join('\n')
    return {
      word, sentence: '', meaning: found?.chips?.[0] || '', translation: '', reading: fill ? (found?.entries?.[0]?.reading || romanOf(word) || '') : '',
      source: '', url: '', notes, dialect, dialectMode: mode, pronunciationGuide: guide
    }
  }

  const sheet = createSubtitlesSheet({
    state: () => ({
      kelma, kelmaToken: session?.kelmaToken, page, study, title: tabTitle, embedded: localEmbedded, dialect: videoDialect.name || '',
      access: pendingAccess && !$('site-access').hidden ? { label: $('site-access').textContent, all: Boolean(pendingAccess.all) } : null,
      tab: tabId ? { id: tabId, url: page?.page, title: tabTitle } : null
    }),
    allowAccess,
    // Look again: the page is read afresh (its player may have loaded them since).
    lookAgain: async () => { const tab = tabId ? await api.tabs.get(tabId).catch(() => null) : await activeTab(); if (tab) await followTab(tab, { force: true }) },
    readTracks,
    cuesOfTrack,
    setTrack: async (found, tab) => {
      if (!study.from && found.lang) await adoptLanguage(found.lang, 'these subtitles')
      await setTrack(found, tab?.id ? await api.tabs.get(tab.id).catch(() => tab) : tab)
    },
    run,
    status,
    onMaking: (making) => { makingSubtitles = making; render() }
  })
  $('open-subtitles').addEventListener('click', () => void sheet.open())
  // A review break: the video and the timer wait, and carry on after.
  let resumeAfterBreak = null
  const reviewBreaks = createReviewBreaks({
    onActive(active) {
      if (active) {
        const playing = Boolean(lastPlayer && !lastPlayer.paused && overlay.connected)
        const resumeTimer = timer.hold()
        overlay.pause()
        resumeAfterBreak = () => { resumeTimer(); if (playing) overlay.play() }
      } else {
        resumeAfterBreak?.()
        resumeAfterBreak = null
      }
    }
  })
  $('review-breaks-group').addEventListener('click', () => reviewBreaks.openSettings())
  $('ask-assistant').addEventListener('click', () => {
    const view = inspector.snapshot()
    if (!view) return
    const line = track?.cues[playing]?.text || ''
    selectTab('assistant')
    assistant.open(`What does “${view.text}” mean${line && line.includes(view.text) ? ` in “${line}”` : ''}? Explain it for a ${study.to || 'learner'} speaker.`)
  })
  const assistant = createAssistant({
    activeTab,
    // What the learner studies beside the assistant.
    async studyPage() {
      if (!page) return null
      const now = lastPlayer ? lastPlayer.time + (lastPlayer.paused ? 0 : (Date.now() - lastPlayer.at) / 1000) : null
      return {
        url: page.page, title: tabTitle, sourceValue: page.value, youtubeId: page.youtubeId || '',
        studying: Boolean(track && overlay.connected), time: overlay.connected && now !== null ? now : null, duration: null
      }
    },
    onSubtitlesChanged(keys) {
      if (page && (keys.includes(page.sourceKey) || keys.includes(videoDialect.sourceKey))) void activeTab().then(tab => followTab(tab, { force: true }))
    }
  })

  // ---- The session ------------------------------------------------------------------------------------
  async function refreshSession() {
    const stored = await storeGet([KEYS.server, KEYS.syncToken, KEYS.syncUser, KEYS.kelmaToken, CONNECT_ONLY])
    const token = stored[KEYS.syncToken]
    const kelmaToken = stored[KEYS.server] === DEFAULT_SERVER ? stored[KEYS.kelmaToken] || null : null
    await connectCards.load()
    // Without an account: Kelma Review or Anki on this computer.
    const connectOnly = !token && stored[CONNECT_ONLY] === true
    const connectOwner = connectOnly ? JSON.stringify(['connect', connectCards.config.url]) : ''
    if (session?.token === token && session?.kelmaToken === kelmaToken && (session?.connectOwner || '') === connectOwner) return
    // The last of the time counts for the account it was studied with.
    void timer.flush()
    timer.dispose()
    studySession = null
    progressView.set(null)
    session = token ? { owner: JSON.stringify([stored[KEYS.server], String(stored[KEYS.syncUser] || '').toLowerCase()]), server: stored[KEYS.server], token, kelmaToken }
      : connectOnly ? { owner: connectOwner, connectOwner, server: null, token: null, kelmaToken: null } : null
    kelma = kelmaToken ? createKelmaApi(kelmaToken, undefined, { onWordsSaved: tellKelmaPages }) : null
    cardLinker?.close()
    cardLinker?.deckChanged()
    page = null
    tabId = undefined
    visited.clear()
    dismissed.clear()
    sheet.cancel()
    kelmaCards.clear()
    kelmaCardMaker.reset()
    assistant.reset()
    reviewBreaks.reset()
    if (kelmaToken) reviewBreaks.load()
    $('tab-assistant').hidden = !kelma
    editor.reset({ kelmaAi: Boolean(kelma) })
    clearTrack()
    selectTab('inspector')
    setupOpen(false)
    // The Card Maker: kelma.tech's for a Kelma account (the panel's own until it's
    // there), the panel's for every other.
    if (kelma) kelmaCardMaker.load()
    kelmaSync = true
    if (kelma) { const api = kelma; void api.syncAvailable().then(value => { if (kelma === api) kelmaSync = value }, () => { if (kelma === api) kelmaSync = false }) }
    reviewCards.clear()
    renderCardsMode()
    lookups.render()
    renderCardMode()
    if (kelma) void kelmaCards.show('ready')
    renderTimer()
    if (!session) return
    lemmaMarks = new Map()
    try {
      if (kelma) [study, streaksOn] = await Promise.all([loadKelmaStudy(kelma), kelma.streaksOn().catch(() => true)])
      else study = await loadLocalStudy(session.owner)
    } catch (err) {
      study = await loadLocalStudy(session.owner)
      status(`Couldn’t load your Kelma settings: ${err.message}`)
    }
    renderStudy()
    // A Kelma account: romanization as set on kelma.tech (when it's set there).
    if (kelma) {
      const shared = fromKelmaTransliteration(study.videoSettings?.subtitleTransliteration, romanPreference)
      if (shared.on !== romanPreference.on || shared.style !== romanPreference.style) setRomanPreference(shared, { save: false })
    }
    deckDialects = ((await storeGet(DECK_DIALECTS))[DECK_DIALECTS] || {})[session.owner] || {}
    videoDialects = ((await storeGet(VIDEO_DIALECTS))[VIDEO_DIALECTS] || {})[session.owner] || {}
    if (!kelma || connectCards.active()) void refreshDecks()
    if (connectCards.active()) void connectCards.check()
    if (kelma) { void timer.setDeck(study.deck); void shareProgress() } else timer.dispose()
    renderTimer()
    romanizer.retry()
    await romanizer.setLanguage(romanLanguage())
    await loadWords()
    await followTab(await activeTab(), { force: true })
  }

  api.storage.onChanged.addListener(changes => {
    if (changes[TEXT_MODEL]) { textModel = String(changes[TEXT_MODEL].newValue || '').trim(); render() }
    if (changes[ROMANIZATION_KEY]) {
      const next = romanizationPreference(changes[ROMANIZATION_KEY].newValue)
      if (next.on !== romanPreference.on || next.style !== romanPreference.style) setRomanPreference(next, { save: false })
    }
    if (changes['lle.pendingStudyCard'] || changes[KEYS.syncToken]) void editor.refreshPending().then(render, () => {})
    if (changes[KEYS.syncToken] || changes[KEYS.kelmaToken] || changes[KEYS.server] || changes[CONNECT_ONLY]) void refreshSession()
    if (changes[CARD_WRITER]) { writerChoice = WRITERS.includes(changes[CARD_WRITER].newValue) ? changes[CARD_WRITER].newValue : null; renderCardMode() }
    if (changes[CARD_AI]) { cardAi = cardAiConfig(changes[CARD_AI].newValue); renderCardPlan() }
    if (changes[CARD_BOTH]) { cardBothSides = changes[CARD_BOTH].newValue !== false; renderCardPlan() }
    if (changes[CARD_TRANSLIT]) { cardTransliteration = changes[CARD_TRANSLIT].newValue !== false; renderLanguage() }
    if (changes['lle.openRouterVault']) renderCardMode()
  })
  void editor.refreshPending().then(render, () => {})
  void storeGet([TEXT_MODEL, ROMANIZATION_KEY, PLAYBACK]).then(stored => {
    textModel = String(stored[TEXT_MODEL] || '').trim()
    romanPreference = romanizationPreference(stored[ROMANIZATION_KEY])
    const saved = stored[PLAYBACK] || {}
    playback = {
      autoPause: saved.autoPause === true,
      pauseOnTap: saved.pauseOnTap !== false,
      rate: Number(saved.rate) >= 0.25 && Number(saved.rate) <= 4 ? Math.round(Number(saved.rate) * 100) / 100 : 1,
      translation: saved.translation === true,
      readingAids: saved.readingAids === true,
      pauseAt: ['start', 'end', 'both'].includes(saved.pauseAt) ? saved.pauseAt : 'end',
      condensed: saved.condensed === true,
      fastForward: saved.fastForward === true,
      repeat: saved.repeat === 'always' ? 'always' : Math.max(0, Math.min(9, Number(saved.repeat) || 0)),
      lastRepeat: saved.lastRepeat === 'always' ? 'always' : Math.max(1, Math.min(9, Number(saved.lastRepeat) || 1)),
      show: saved.show === 'paused' ? 'paused' : 'always',
      blur: saved.blur === true,
      size: [0.85, 1, 1.2, 1.45].includes(Number(saved.size)) ? Number(saved.size) : 1,
      background: [0, 0.45, 0.74].includes(Number(saved.background)) ? Number(saved.background) : 0.74,
      place: saved.place === 'top' ? 'top' : 'bottom',
      shortcuts: saved.shortcuts !== false,
      hoverPause: saved.hoverPause === true,
      hideNotes: saved.hideNotes === true,
      recordTab: saved.recordTab === true
    }
  }, () => {}).then(() => lookups.load()).then(async () => {
    const stored = await storeGet([CARD_WRITER, CARD_MODE, CARD_AI, CARD_BOTH, CARD_TRANSLIT])
    cardTransliteration = stored[CARD_TRANSLIT] !== false
    // (Before, "I fill it in myself" was the only choice.)
    writerChoice = WRITERS.includes(stored[CARD_WRITER]) ? stored[CARD_WRITER] : ['manual', 'check'].includes(stored[CARD_MODE]) ? 'you' : null
    cardAi = cardAiConfig(stored[CARD_AI])
    cardBothSides = stored[CARD_BOTH] !== false
  }).catch(() => {}).then(refreshSession)

  planReady = true
  return {
    /** Settings was opened: what the cards will be, as things are now. */
    renderSettings: () => { renderCardPlan(); renderLanguage(); renderWordSettings() },
    // The OpenRouter key was unlocked, locked or changed.
    updateAiControls() {
      editor.updateAiControls()
      lookups.render()
      render()
      if (!kelma && romanSource()) { romanizer.retry(); romanizeTrack() }
    },
    cancelAi: () => editor.cancelAi()
  }
}
