import { LANGUAGES, createKelmaApi, languageCode } from '../lib/kelma-api.js'
import { ensureLibrarySource, libraryLink, librarySourceKey, saveLibrarySubtitles, uploadLibraryVideo } from '../lib/kelma-library.js'
import { generateKelmaSubtitles, youtubeSource } from '../lib/kelma-subtitles.js'
import { SiteAccessError, createOverlayBridge, requestSiteAccess } from '../lib/overlay-bridge.js'
import { pageSource, pickPageTrack, readPageSubtitles } from '../lib/page-subtitles.js'
import { scenePayload } from '../lib/scene-payload.js'
import { DEFAULT_SERVER } from '../lib/server-url.js'
import { KEYS, storeGet } from '../lib/store.js'
import { suggestTranslations } from '../lib/study-ai.js'
import { loadKelmaStudy, loadLocalStudy, saveKelmaStudy, saveLocalStudy } from '../lib/study-settings.js'
import { clock, cuesToSrt, normalizeCues, parseSubtitles } from '../lib/subtitles.js'
import { kelmaWords, localWords } from '../lib/word-store.js'
import { cleanSelection, textParts, wordKey } from '../lib/words.js'
import { createCardEditor } from './card-editor.js'
import { createInspector } from './inspector.js'
import { createMadeCards } from './made-cards.js'

const api = globalThis.browser ?? globalThis.chrome
const $ = id => document.getElementById(id)
const TEXT_MODEL = 'lle.openRouterTextModel'
const ORIGINS = { youtube: 'YouTube captions', speech: 'from the speech', picture: 'from the picture', page: 'from the page', file: 'uploaded', edited: 'your edits', saved: 'saved' }
const TABS = ['inspector', 'cards', 'transcript']

async function account() {
  const stored = await storeGet([KEYS.server, KEYS.syncUser, KEYS.syncToken])
  const server = stored[KEYS.server]
  const user = stored[KEYS.syncUser]
  const token = stored[KEYS.syncToken]
  if (!server || !user || !token) throw new Error('Sign in to KelmaSync first.')
  return { owner: JSON.stringify([server, user.trim().toLowerCase()]), server, token }
}

export function wireStudyPanel({ getOpenRouterKey, openKeySettings }) {
  let session = null // { owner, server, token, kelmaToken }
  let kelma = null // Kelma's API, for a Kelma account on Kelma's server
  let study = { deck: '', decks: [], from: '', to: '', languages: {}, videoSettings: {} }
  let words = localWords('none', { from: '' })
  let page = null // the followed tab's page (pageSource)
  let tabId
  let track = null // { cues, title }
  let playing = -1
  let busy = false
  let subtitleRequest
  let following = 0
  let pendingAccess = null
  let cloudUploads = new WeakMap()
  // The subtitles of tabs the learner left, so coming back doesn't search again
  // (or lose subtitles they uploaded).
  const visited = new Map() // tabId -> { sourceKey, track }
  const dialog = $('subtitles-dialog')

  const status = text => { $('study-status').textContent = text }
  const trackStatus = text => { $('overlay-status').textContent = text }
  const dialogStatus = text => { $('subtitle-dialog-status').textContent = text }
  const lines = () => `${track.cues.length} line${track.cues.length === 1 ? '' : 's'}`

  // ---- Busy work and its errors ---------------------------------------------
  async function run(work, { inDialog = false } = {}) {
    if (busy) return
    busy = true
    render()
    $('study-error').hidden = true
    $('subtitles-dialog-error').hidden = true
    if (inDialog) dialogStatus('')
    try {
      await work()
    } catch (error) {
      const output = inDialog && dialog.open ? $('subtitles-dialog-error') : $('study-error')
      output.textContent = error.message || 'Something went wrong.'
      output.hidden = false
    } finally {
      busy = false
      await editor.refreshPending().catch(() => {})
      render()
    }
  }

  function render() {
    $('open-subtitles').disabled = busy && !dialog.open
    $('toggle-overlay').hidden = !track
    $('toggle-overlay').textContent = overlay.connected ? 'Hide' : 'Show'
    editor.render(busy)
    renderDialog()
  }

  // ---- Tabs ------------------------------------------------------------------
  function selectTab(name) {
    for (const tab of TABS) {
      const on = tab === name
      $(`tab-${tab}`).setAttribute('aria-selected', String(on))
      $(`tab-${tab}`).tabIndex = on ? 0 : -1
      $(`panel-${tab}`).hidden = !on
    }
    if (name === 'transcript') scrollToPlaying()
  }
  for (const tab of TABS) $(`tab-${tab}`).addEventListener('click', () => selectTab(tab))
  document.querySelector('.tabs').addEventListener('keydown', event => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    if (!step) return
    const index = TABS.findIndex(tab => $(`tab-${tab}`).getAttribute('aria-selected') === 'true')
    const next = TABS[(index + step + TABS.length) % TABS.length]
    selectTab(next)
    $(`tab-${next}`).focus()
  })

  // ---- What is studied ------------------------------------------------------
  function renderStudy() {
    $('summary-deck').textContent = study.deck || 'Choose a deck'
    $('summary-languages').textContent = study.from && study.to ? `${study.from} → ${study.to}` : 'Choose languages'
    $('study-deck').value = study.deck
    $('deck-options').replaceChildren(...study.decks.map(name => new Option(name)))
    for (const [id, value] of [['study-from', study.from], ['study-to', study.to]]) {
      const select = $(id)
      if (select.options.length <= 1) select.append(...LANGUAGES.map(name => new Option(name)))
      if (value && ![...select.options].some(option => option.value === value)) select.append(new Option(value))
      select.value = value || ''
    }
    $('study-setup-help').textContent = kelma ? 'Shared with kelma.tech and the Kelma apps.' : 'Saved in this browser.'
  }

  function setupOpen(open) {
    $('study-setup').hidden = !open
    $('study-setup-toggle').setAttribute('aria-expanded', String(open))
  }
  $('study-setup-toggle').addEventListener('click', () => setupOpen($('study-setup').hidden))

  async function changeStudy(patch) {
    const before = study.from
    study = { ...study, ...patch }
    if (patch.deck !== undefined && study.languages[study.deck]) {
      study.from = study.languages[study.deck].from || study.from
      study.to = study.languages[study.deck].to || study.to
    }
    if (study.deck && study.from && study.to) study.languages = { ...study.languages, [study.deck]: { ...study.languages[study.deck], from: study.from, to: study.to } }
    renderStudy()
    try {
      if (kelma) study.videoSettings = await saveKelmaStudy(kelma, study)
      else if (session) await saveLocalStudy(session.owner, study)
    } catch (error) {
      status(`Not saved: ${error.message}`)
    }
    await loadWords()
    if (study.from !== before) await followTab(await activeTab(), { force: true })
  }
  $('study-deck').addEventListener('change', () => {
    const deck = $('study-deck').value.trim()
    if (deck && deck !== study.deck) void changeStudy({ deck })
  })
  $('study-from').addEventListener('change', () => void changeStudy({ from: $('study-from').value }))
  $('study-to').addEventListener('change', () => void changeStudy({ to: $('study-to').value }))

  // ---- The learner's words ---------------------------------------------------
  async function openRouterSuggest(text, context) {
    const token = getOpenRouterKey()
    const model = (await storeGet(TEXT_MODEL))[TEXT_MODEL]
    if (!token || !model) return []
    return suggestTranslations({ token, model, text, context, from: study.from, to: study.to })
  }

  async function loadWords() {
    words = kelma
      ? kelmaWords(kelma, { from: study.from, to: study.to, videoSettings: study.videoSettings })
      : localWords(session?.owner || 'none', { from: study.from, suggest: openRouterSuggest })
    if (study.from) await words.load().catch(error => status(`Couldn’t load your words: ${error.message}`))
    repaintStates()
    inspector.refresh()
  }

  // Learning states of the track's words, for the line on the video.
  function trackStates() {
    const states = {}
    if (!track) return states
    const seen = new Set()
    for (const cue of track.cues) {
      for (const part of textParts(cue.text)) {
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

  function repaintStates() {
    const states = trackStates()
    overlay.states(states)
    for (const span of $('transcript').querySelectorAll('.tw')) {
      span.className = `tw${states[span.dataset.key] ? ` s-${states[span.dataset.key]}` : ''}`
    }
  }

  // ---- Transcript ------------------------------------------------------------
  function renderTranscript() {
    const list = $('transcript')
    list.replaceChildren()
    $('transcript-empty').hidden = Boolean(track)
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
      for (const part of textParts(cue.text)) {
        if (!part.word) { text.append(part.text); continue }
        const word = document.createElement('span')
        word.className = 'tw'
        word.dataset.key = wordKey(part.text)
        word.textContent = part.text
        text.append(word)
      }
      item.append(time, text)
      fragment.append(item)
    })
    list.append(fragment)
    repaintStates()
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
    if (!$('transcript').matches(':hover')) scrollToPlaying()
  }

  function inspect(text, cueIndex) {
    const cue = track?.cues[cueIndex]
    overlay.pause()
    selectTab('inspector')
    void inspector.open({ text, context: cue?.text || '', cueIndex })
  }

  $('transcript').addEventListener('click', event => {
    const item = event.target.closest('li')
    if (!item || !track) return
    const index = Number(item.dataset.index)
    if (event.target.closest('.time')) { overlay.seek(track.cues[index].start); return }
    const selected = String(getSelection()?.toString() || '').trim()
    if (selected && item.contains(getSelection().anchorNode)) { inspect(cleanSelection(selected), index); return }
    const word = event.target.closest('.tw')
    if (word) inspect(word.textContent, index)
  })

  // ---- The line on the video -------------------------------------------------
  const overlay = createOverlayBridge({
    onMessage(message) {
      if (message.type === 'cue') setPlaying(Number.isInteger(message.index) && track?.cues[message.index] ? message.index : -1)
      else if (message.type === 'select' && track?.cues[message.index] && typeof message.text === 'string') {
        selectTab('inspector')
        void inspector.open({ text: message.text, context: track.cues[message.index].text, cueIndex: message.index })
      } else if (message.type === 'player' && track) {
        trackStatus(message.found ? `${lines()} · on the video. Tap a word to look it up.` : `${lines()} · waiting for the video…`)
      }
    },
    onDisconnect() {
      setPlaying(-1)
      if (track) trackStatus(`${lines()} · not on the video. Choose Show to put them back.`)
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
    if (!tab) { trackStatus(`${lines()}. Open the video’s tab to see them on it.`); return }
    trackStatus('Connecting to the video…')
    try {
      await overlay.show(track.cues, tab, trackStates())
      trackStatus(`${lines()} · on the video. Tap a word to look it up.`)
    } catch (error) {
      if (error instanceof SiteAccessError) {
        pendingAccess = { origin: error.origin, tab }
        $('site-access').textContent = `Allow Kelma on ${new URL(error.origin).hostname}`
        $('site-access').hidden = false
        trackStatus(`${lines()}. Kelma needs this site’s permission to show them on the video.`)
      } else {
        trackStatus(`${lines()}. ${error.message}`)
      }
    }
    render()
  }

  $('site-access').addEventListener('click', () => {
    if (!pendingAccess) return
    const { origin, tab } = pendingAccess
    // Asked straight from the click, as browsers require.
    void requestSiteAccess(origin).then(granted => { if (granted) void showOnVideo(tab) })
  })

  $('toggle-overlay').addEventListener('click', async () => {
    if (overlay.connected) { overlay.hide(); trackStatus(`${lines()} · hidden on the video.`); render(); return }
    await showOnVideo(tabId ? await api.tabs.get(tabId).catch(() => null) : await activeTab())
  })

  function clearTrack() {
    track = null
    overlay.hide()
    setPlaying(-1)
    renderTranscript()
    inspector.clear()
    $('track-title').textContent = 'No subtitles yet'
    $('site-access').hidden = true
    render()
  }

  async function setTrack({ cues, title }, tab) {
    track = { cues, title }
    playing = -1
    $('track-title').textContent = title
    renderTranscript()
    if (dialog.open) dialog.close()
    await showOnVideo(tab)
  }

  // ---- Finding a video's subtitles ---------------------------------------------
  async function readTracks(tab) {
    if (!tab?.id) return []
    try {
      const [result] = await api.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: readPageSubtitles })
      return Array.isArray(result?.result) ? result.result : []
    } catch { return [] }
  }
  const cuesOfTrack = item => (item.text ? parseSubtitles(item.text) : normalizeCues(item.cues)).slice(0, 10_000)

  // The video's subtitles in the language studied: saved in the Kelma library
  // (for its library item, or the page), YouTube's captions, else the page's own.
  async function findSubtitles(tab) {
    const code = languageCode(study.from)
    if (kelma && code) {
      const library = await kelma.library().catch(() => null)
      const items = Array.isArray(library?.sources) ? library.sources : []
      const item = items.find(source => Array.isArray(source.pages) && source.pages.includes(page.page)) ||
        items.find(source => typeof source.value === 'string' && librarySourceKey(source.value) === page.sourceKey)
      const saved = await kelma.subtitles(item ? librarySourceKey(item.value) : page.sourceKey, code).catch(() => null)
      const savedCues = saved?.srt ? parseSubtitles(saved.srt) : []
      if (savedCues.length) return { cues: savedCues, title: `${study.from} · ${ORIGINS[saved.track?.source] || 'saved'}` }
      if (page.youtubeId) {
        const youtube = await kelma.youtubeSubtitles(page.youtubeId, code).catch(() => null)
        const cues = youtube ? parseSubtitles(youtube.srt) : []
        if (cues.length) {
          void kelma.saveSubtitles(page.sourceKey, youtube.srt, { language: code, source: 'youtube' }).catch(() => {})
          return { cues, title: `${study.from} · YouTube captions${youtube.machine ? ' (translated)' : ''}` }
        }
      }
    }
    const own = pickPageTrack(await readTracks(tab), code)
    const cues = own ? cuesOfTrack(own) : []
    return cues.length ? { cues, title: `${own.label || study.from} · from the page` } : null
  }

  async function followTab(tab, { force = false } = {}) {
    // Kelma's own pages (the panel opened as a tab) aren't studied.
    if (tab?.url?.startsWith(api.runtime.getURL(''))) return
    const next = pageSource(tab?.url)
    if (!force && next && next.sourceKey === page?.sourceKey && tab.id === tabId) {
      // The same page reloaded: put the line back on its video.
      if (track && !overlay.connected && tab.status === 'complete') await showOnVideo(tab)
      return
    }
    const ticket = ++following
    if (tabId !== undefined && page && track) {
      visited.delete(tabId)
      visited.set(tabId, { sourceKey: page.sourceKey, track })
      if (visited.size > 20) visited.delete(visited.keys().next().value)
    }
    if (force) visited.clear()
    page = next
    tabId = tab?.id
    clearTrack()
    const back = next && visited.get(tab.id)
    if (back?.sourceKey === next.sourceKey) {
      await setTrack(back.track, tab)
      return
    }
    if (!session) return
    if (!page) {
      trackStatus(tab && !tab.url ? 'Click the Kelma button in the toolbar to study this tab.' : 'Open a page with a video to study it.')
      return
    }
    if (!study.from) { trackStatus('Choose the language you study to find subtitles.'); return }
    trackStatus('Looking for subtitles…')
    const found = await findSubtitles(tab).catch(() => null)
    if (ticket !== following) return
    if (found) await setTrack(found, tab)
    else trackStatus(`No ${study.from} subtitles found for this video. Add some with Subtitles.`)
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
    if (change.url || change.status === 'complete') void followTab(tab)
  })
  // Back in the panel (perhaps after clicking Kelma's toolbar button on a tab).
  window.addEventListener('focus', () => { if (session) void activeTab().then(tab => followTab(tab)) })

  // ---- The Subtitles dialog ------------------------------------------------------
  function renderDialog() {
    const hosted = Boolean(kelma)
    const generating = hosted && dialog.querySelector('input[name="subtitle-mode"]:checked').value === 'generate'
    $('subtitle-modes').hidden = $('subtitle-library-options').hidden = !hosted
    $('subtitle-modes').disabled = busy
    $('subtitle-upload').hidden = $('load-subtitles').hidden = generating
    $('subtitle-generation-controls').hidden = $('generate-subtitles').hidden = !generating
    $('subtitle-generation-controls').disabled = $('generate-subtitles').disabled = busy
    $('subtitle-file').disabled = $('subtitle-media-file').disabled = busy
    $('load-subtitles').disabled = busy || !$('subtitle-file').files.length
    $('stop-subtitle-wait').hidden = !subtitleRequest
    const speech = $('subtitle-method').value === 'speech'
    $('subtitle-model-label').hidden = !speech
    $('subtitle-language-label').hidden = speech && Boolean($('subtitle-model').value)
    for (const button of $('subtitle-found-list').querySelectorAll('button')) button.disabled = busy
  }
  dialog.addEventListener('change', renderDialog)

  // Other subtitles this video has: the page's own tracks, YouTube's captions.
  async function listFound() {
    const list = $('subtitle-found-list')
    list.replaceChildren()
    $('subtitle-found').hidden = true
    const tab = tabId ? await api.tabs.get(tabId).catch(() => null) : null
    if (!tab || !page) return
    const choices = (await readTracks(tab)).map(item => ({
      title: item.label || item.lang || 'Subtitles',
      detail: `From the page${item.lang ? ` · ${item.lang}` : ''}`,
      load: async () => setTrack({ cues: cuesOfTrack(item), title: `${item.label || item.lang || 'Subtitles'} · from the page` }, tab)
    }))
    const code = languageCode(study.from)
    if (kelma && page.youtubeId && code) {
      choices.unshift({
        title: `${study.from} YouTube captions`,
        detail: 'Kelma fetches them; translated if the video has none in this language.',
        load: async () => {
          const youtube = await kelma.youtubeSubtitles(page.youtubeId, code)
          const cues = youtube ? parseSubtitles(youtube.srt) : []
          if (!cues.length) throw new Error(`This video has no ${study.from} captions on YouTube.`)
          void kelma.saveSubtitles(page.sourceKey, youtube.srt, { language: code, source: 'youtube' }).catch(() => {})
          await setTrack({ cues, title: `${study.from} · YouTube captions${youtube.machine ? ' (translated)' : ''}` }, tab)
        }
      })
    }
    for (const choice of choices.slice(0, 8)) {
      const button = document.createElement('button')
      button.type = 'button'
      const title = document.createElement('span')
      title.textContent = choice.title
      const detail = document.createElement('span')
      detail.className = 'help'
      detail.textContent = choice.detail
      button.append(title, detail)
      button.addEventListener('click', () => void run(choice.load, { inDialog: true }))
      list.append(button)
    }
    $('subtitle-found').hidden = !choices.length
    renderDialog()
  }

  $('open-subtitles').addEventListener('click', () => {
    dialogStatus('')
    $('subtitles-dialog-error').hidden = true
    if (!dialog.open) dialog.showModal()
    void listFound()
  })

  async function currentVideoTab(tab) {
    if (!tab?.id) return null
    const current = await api.tabs.get(tab.id).catch(() => null)
    if (!current) return null
    const youtube = youtubeSource(tab.url)
    return (youtube ? youtubeSource(current.url)?.sourceKey === youtube.sourceKey : current.url === tab.url) ? current : null
  }

  async function librarySession() {
    const token = (await storeGet(KEYS.kelmaToken))[KEYS.kelmaToken]
    if (!kelma || session.server !== DEFAULT_SERVER || !token) throw new Error('Sign out and sign back in with your Kelma account to connect the library.')
    return token
  }

  async function subtitleSource({ token, tab, file, signal }) {
    if (!file) return { source: libraryLink(tab) }
    let video = cloudUploads.get(file)
    if (!video) {
      dialogStatus('Uploading your media to Kelma…')
      video = await uploadLibraryVideo({ token, file, signal, onProgress: dialogStatus })
      cloudUploads.set(file, video)
    }
    return { cloudId: video.id, source: { kind: 'url', value: `cloud:${video.id}`, label: video.title || file.name, durationSec: video.durationSec } }
  }

  // Kelma accounts: the video and its subtitles go to the learner's library.
  async function withLibraryJob(title, work) {
    const token = await librarySession()
    const tab = await activeTab()
    const file = $('subtitle-media-file').files[0]
    const controller = new AbortController()
    subtitleRequest = controller
    render()
    try {
      const cues = await work({ token, tab, file, signal: controller.signal })
      if (controller.signal.aborted) return
      await setTrack({ cues, title }, await currentVideoTab(tab))
      status('Video and subtitles saved to your Kelma library.')
    } catch (error) {
      dialogStatus(controller.signal.aborted ? 'Stopped waiting. Check your Kelma library before retrying.' : '')
      if (!controller.signal.aborted) throw error
    } finally {
      subtitleRequest = undefined
    }
  }

  function readCues(text) {
    const cues = parseSubtitles(text).slice(0, 10_000)
    if (!cues.length) throw new Error('No subtitle lines found. Try an SRT or WebVTT file.')
    return cues
  }

  $('load-subtitles').addEventListener('click', () => void run(async () => {
    const file = $('subtitle-file').files[0]
    if (!file) return
    if (file.size > 2 * 1024 * 1024) throw new Error('Choose a subtitle file under 2 MB.')
    const cues = readCues(await file.text())
    const title = `${file.name.replace(/\.(srt|vtt)$/i, '')} · uploaded`
    if (!kelma) {
      await setTrack({ cues, title }, await activeTab())
    } else {
      await withLibraryJob(title, async job => {
        const { source } = await subtitleSource(job)
        dialogStatus('Saving subtitles to your Kelma library…')
        await saveLibrarySubtitles({ token: job.token, source, srtText: cuesToSrt(cues), signal: job.signal })
        return cues
      })
    }
    $('subtitle-file').value = ''
  }, { inDialog: true }))

  $('stop-subtitle-wait').addEventListener('click', () => subtitleRequest?.abort())
  $('generate-subtitles').addEventListener('click', () => void run(async () => {
    const method = $('subtitle-method').value
    const model = method === 'speech' ? $('subtitle-model').value : ''
    const entered = $('subtitle-language').value.trim().toLowerCase()
    const language = (model || entered === 'auto') ? '' : (entered || languageCode(study.from))
    if (language && !/^[a-z]{2,3}$/.test(language)) throw new Error('Enter a language code such as ja, de, or es, or leave it blank.')
    const languageName = language ? new Intl.DisplayNames(['en'], { type: 'language' }).of(language) : ''
    await withLibraryJob(`${languageName || 'Subtitles'} · ${method === 'picture' ? 'from the picture' : 'from the speech'}`, async job => {
      const { token, tab, file, signal } = job
      if (!file && !youtubeSource(tab?.url)) throw new Error('Open a YouTube video or choose a local media file.')
      const { source, cloudId } = await subtitleSource(job)
      dialogStatus('Saving the video to your Kelma library…')
      await ensureLibrarySource({ token, source, signal })
      dialogStatus('Generating subtitles…')
      const text = await generateKelmaSubtitles({
        token, address: tab?.url, cloudId, method, language, languageName, model, signal,
        onProgress({ message, progress }) { dialogStatus(Number.isFinite(progress) ? `${progress}% · ${message}` : message) }
      })
      return readCues(text)
    })
  }, { inDialog: true }))

  // ---- Making cards -----------------------------------------------------------------
  const sceneNotice = captured => captured?.skipped === 'protected' ? 'This video is copy-protected, so the card has no scene.'
    : captured?.skipped === 'ad' ? 'An ad was playing, so the card has no scene.'
      : captured?.missing && !captured.audio && !captured.tapAudio ? `No recording of the line (${captured.missing}); the card uses a generated voice.` : ''

  async function makeCard({ text, meaning, context, cueIndex, useScene }) {
    const cue = useScene ? track?.cues[cueIndex] : null
    if (kelma) {
      if (!study.deck) { setupOpen(true); inspector.error('Choose a deck for new cards first.'); return }
      if (!study.from || !study.to) { setupOpen(true); inspector.error('Choose the languages first.'); return }
      const scene = cue
        ? overlay.scene(cue.start, cue.end, { tap: true }).then(captured => {
          const notice = sceneNotice(captured)
          if (notice) inspector.status(notice)
          return captured && !captured.error ? scenePayload(captured, { line: cue.text, word: text }) : null
        })
        : null
      inspector.status(`Making a card for “${text}”. Keep watching; it appears in Cards.`)
      const body = {
        text, word: text, deckName: study.deck, translateFrom: study.from, translateTo: study.to,
        suggestedTranslation: meaning, pronunciationContext: context,
        includeGrammar: study.videoSettings?.grammarTips === true
      }
      try {
        await madeCards.make(text, body, scene)
        inspector.status(`The card for “${text}” is ready to review in Cards.`)
      } catch (error) {
        inspector.error(error.message || 'The card could not be made.')
      }
      return
    }
    const captured = cue ? await overlay.scene(cue.start, cue.end, { tap: false }) : null
    editor.fill({ front: context || text, back: meaning ? `${text} — ${meaning}` : text, captured })
    selectTab('cards')
    status(sceneNotice(captured))
    $('study-front').focus()
  }

  const editor = createCardEditor({ account, getStudy: () => study, getOpenRouterKey, openKeySettings, run, status })
  const inspector = createInspector({
    words: () => words,
    study: () => study,
    kelma: () => kelma,
    sceneAvailable: cueIndex => overlay.connected && cueIndex >= 0,
    onStates: repaintStates,
    onMakeCard: makeCard
  })
  const madeCards = createMadeCards({
    kelma: () => kelma,
    study: () => study,
    onCount(count, message) {
      $('cards-badge').textContent = String(count)
      $('cards-badge').hidden = !count
      if (message) status(message)
    },
    onAdded() {
      void words.load().catch(() => {}).then(() => { repaintStates(); inspector.refresh() })
    }
  })

  // ---- The session ----------------------------------------------------------------
  async function refreshSession() {
    const stored = await storeGet([KEYS.server, KEYS.syncToken, KEYS.syncUser, KEYS.kelmaToken])
    const token = stored[KEYS.syncToken]
    const kelmaToken = stored[KEYS.server] === DEFAULT_SERVER ? stored[KEYS.kelmaToken] || null : null
    if (session?.token === token && session?.kelmaToken === kelmaToken) return
    session = token ? { owner: JSON.stringify([stored[KEYS.server], String(stored[KEYS.syncUser] || '').toLowerCase()]), server: stored[KEYS.server], token, kelmaToken } : null
    kelma = kelmaToken ? createKelmaApi(kelmaToken) : null
    page = null
    tabId = undefined
    visited.clear()
    cloudUploads = new WeakMap()
    madeCards.clear()
    editor.reset({ hosted: stored[KEYS.server] === DEFAULT_SERVER, kelmaAi: Boolean(kelma) })
    clearTrack()
    $('cards-empty').textContent = kelma ? 'Cards you make from the inspector appear here for review.' : 'Make a card from the inspector, or write one below.'
    if (!session) return
    try {
      study = kelma ? await loadKelmaStudy(kelma) : await loadLocalStudy(session.owner)
    } catch (error) {
      study = await loadLocalStudy(session.owner)
      status(`Couldn’t load your Kelma settings: ${error.message}`)
    }
    renderStudy()
    setupOpen(!study.from || !study.to)
    await loadWords()
    await followTab(await activeTab(), { force: true })
  }

  api.storage.onChanged.addListener(changes => {
    if (changes['lle.pendingStudyCard'] || changes[KEYS.syncToken]) void editor.refreshPending().then(render, () => {})
    if (changes[KEYS.syncToken] || changes[KEYS.kelmaToken] || changes[KEYS.server]) void refreshSession()
  })
  void editor.refreshPending().then(render, () => {})
  void refreshSession()

  return {
    updateAiControls: () => editor.updateAiControls(),
    cancelAi: () => editor.cancelAi()
  }
}
