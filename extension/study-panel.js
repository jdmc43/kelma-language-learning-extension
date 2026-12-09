import { videoAction } from './lib/scene.js'
import { DEFAULT_SERVER } from './lib/server-url.js'
import { generateStudyAi } from './lib/study-ai.js'
import { generateKelmaSubtitles, youtubeSource } from './lib/kelma-subtitles.js'
import { ensureLibrarySource, libraryLink, saveLibrarySubtitles, uploadLibraryVideo } from './lib/kelma-library.js'
import { createOverlayBridge } from './lib/overlay-bridge.js'
import { confirmAction } from './lib/panel-dialog.js'
import { KEYS, storeGet, storeRemove, storeSet } from './lib/store.js'
import { createStudyCard } from './lib/study-card.js'
import { cuesToSrt, parseSubtitles } from './lib/subtitles.js'
import { syncStudyCard } from './lib/sync-client.js'

const api = globalThis.browser ?? globalThis.chrome
const pendingKey = 'lle.pendingStudyCard'
const $ = id => document.getElementById(id)
const AI_ACTIONS = { translation: 'Translate to back', image: 'Generate image', speech: 'Generate audio' }

async function account() {
  const stored = await storeGet([KEYS.server, KEYS.syncUser, KEYS.syncToken])
  const server = stored[KEYS.server]
  const user = stored[KEYS.syncUser]
  const token = stored[KEYS.syncToken]
  if (!server || !user || !token) throw new Error('Sign in to KelmaSync first.')
  return { owner: JSON.stringify([server, user.trim().toLowerCase()]), server, token }
}

export function wireStudyPanel({ getOpenRouterKey, openKeySettings }) {
  let cues = []
  let scene = {}
  let generated = {}
  let aiRequest
  let subtitleRequest
  let lastAiSession
  let cloudUploads = new WeakMap()
  let busy = false
  let pending = false
  let playingIndex = -1
  let editorOpen = false
  let hosted = false
  const aiModels = new Map()
  const overlay = createOverlayBridge({
    onMessage(message) {
      if (message?.type === 'cue') {
        playingIndex = Number.isInteger(message.index) && cues[message.index] ? message.index : -1
        render()
      } else if (message?.type === 'select' && !busy && Number.isInteger(message.index) && cues[message.index] &&
          typeof message.text === 'string' && message.text && cues[message.index].text.includes(message.text)) {
        $('subtitle-cue').selectedIndex = message.index
        selectLine(message.text)
      } else if (message?.type === 'player') {
        overlayStatus(message.found ? `${cues.length} lines on video. Click a word or drag to select a phrase.` : 'Waiting for a video in this tab…')
      }
    },
    onDisconnect() {
      playingIndex = -1
      overlayStatus('Overlay disconnected. Open Kelma on the video tab and select Show on video.')
      render()
    }
  })
  const cue = () => cues[$('subtitle-cue').selectedIndex]
  const status = text => { $('study-status').textContent = text }
  const overlayStatus = text => { $('overlay-status').textContent = text }
  const dialog = $('subtitles-dialog')
  function render() {
    const loaded = cues.length > 0
    const captions = $('open-subtitles')
    captions.disabled = busy
    captions.textContent = loaded ? 'Change subtitles' : 'Add subtitles'
    captions.className = loaded ? 'secondary' : 'primary'
    $('subtitle-tools').hidden = $('toggle-overlay').hidden = !loaded
    $('toggle-overlay').disabled = busy
    $('toggle-overlay').textContent = overlay.tabId === undefined ? 'Show on video' : 'Hide on video'
    $('use-playing-line').hidden = playingIndex < 0
    $('use-playing-line').disabled = busy
    $('subtitle-cue').disabled = busy
    $('seek-cue').disabled = $('capture-cue').disabled = busy || !cue()
    $('capture-cue').hidden = !loaded
    $('card-editor').hidden = !editorOpen
    $('write-card').hidden = editorOpen
    $('write-card').disabled = busy
    $('save-card').disabled = busy || pending
    $('study-ai-controls').disabled = busy
    $('retry-card').disabled = $('discard-card').disabled = busy
    renderAttachments()
    renderSubtitleDialog()
  }

  async function refreshPending() {
    const row = (await storeGet(pendingKey))[pendingKey]
    pending = Boolean(row)
    $('pending-card').hidden = !pending
    if (row) {
      const current = await account().catch(() => null)
      const own = row.owner === current?.owner
      $('pending-summary').textContent = own
        ? `Saved on this device for ${row.card.deck_name}. Retry won’t create a duplicate.`
        : 'A pending card belongs to another account. Sign in to that account to retry or discard it.'
      $('retry-card').hidden = $('discard-card').hidden = !own
    }
    render()
  }

  async function run(work, { inDialog = false } = {}) {
    if (busy) return
    busy = true
    render()
    $('study-error').hidden = true
    $('subtitles-dialog-error').hidden = true
    if (inDialog) dialogStatus('')
    status('')
    try {
      await work()
    } catch (error) {
      status('')
      const output = inDialog && dialog.open ? $('subtitles-dialog-error') : $('study-error')
      output.textContent = error.message || 'The operation failed.'
      output.hidden = false
    } finally {
      busy = false
      await refreshPending().catch(() => render())
    }
  }

  function selectLine(text = cue()?.text) {
    editorOpen = true
    scene = {}
    generated = {}
    $('study-front').value = text?.slice(0, 4000) || ''
    status('')
    render()
  }

  async function displayOverlay(tab) {
    playingIndex = -1
    overlayStatus('Connecting to the video…')
    try {
      await overlay.show(cues, tab)
    } catch (error) {
      overlayStatus(`${cues.length} lines loaded. ${error.message}`)
    }
    render()
  }

  function readCues(text) {
    const parsed = parseSubtitles(text).slice(0, 10_000)
    if (!parsed.length) throw new Error('No subtitle lines found. Try an SRT or WebVTT file.')
    return parsed
  }

  async function loadCues(parsed, tab) {
    cues = parsed
    const fragment = document.createDocumentFragment()
    for (const [index, line] of cues.entries()) {
      fragment.append(new Option(`${Math.floor(line.start / 60)}:${String(Math.floor(line.start % 60)).padStart(2, '0')} · ${line.text.slice(0, 150)}`, index))
    }
    $('subtitle-cue').replaceChildren(fragment)
    $('subtitle-file').value = ''
    selectLine()
    if (dialog.open) dialog.close()
    if (tab === false) {
      overlay.hide()
      playingIndex = -1
      overlayStatus(`${cues.length} lines loaded. Go back to the video tab and select Show on video.`)
      render()
    } else {
      await displayOverlay(tab)
    }
  }

  $('write-card').addEventListener('click', () => {
    editorOpen = true
    render()
    $('study-front').focus()
  })
  $('open-subtitles').addEventListener('click', () => {
    dialogStatus('')
    $('subtitles-dialog-error').hidden = true
    if (!dialog.open) dialog.showModal()
  })
  $('toggle-overlay').addEventListener('click', () => void run(async () => {
    if (overlay.tabId === undefined) await displayOverlay()
    else {
      overlay.hide()
      playingIndex = -1
      overlayStatus(`${cues.length} lines loaded · overlay hidden`)
    }
  }))
  $('use-playing-line').addEventListener('click', () => {
    if (!cues[playingIndex]) return
    $('subtitle-cue').selectedIndex = playingIndex
    selectLine()
  })
  const dialogStatus = text => { $('subtitle-dialog-status').textContent = text }
  function renderSubtitleDialog() {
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
  }

  dialog.addEventListener('change', renderSubtitleDialog)
  async function currentVideoTab(tab) {
    if (!tab?.id) return false
    const current = await api.tabs.get(tab.id).catch(() => null)
    if (!current) return false
    const youtube = youtubeSource(tab.url)
    return (youtube ? youtubeSource(current.url)?.sourceKey === youtube.sourceKey : current.url === tab.url) ? current : false
  }

  async function librarySession(session) {
    const token = (await storeGet(KEYS.kelmaToken))[KEYS.kelmaToken]
    if (session.server !== DEFAULT_SERVER || !token) throw new Error('Sign out and sign back in with your Kelma account to connect the library.')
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

  async function withKelmaSubtitleJob(session, work) {
    const token = await librarySession(session)
    const [tab] = await api.tabs.query({ active: true, currentWindow: true })
    const file = $('subtitle-media-file').files[0]
    const controller = new AbortController()
    const { signal } = controller
    subtitleRequest = controller
    render()
    try {
      const parsed = await work({ token, tab, file, signal })
      if (signal.aborted || (await account()).token !== session.token) return
      await loadCues(parsed, await currentVideoTab(tab))
      status('Video and subtitles saved to your Kelma library.')
    } catch (error) {
      dialogStatus(signal.aborted ? 'Stopped waiting. Check your Kelma library before retrying.' : '')
      if (!signal.aborted) throw error
    } finally {
      subtitleRequest = undefined
    }
  }

  $('load-subtitles').addEventListener('click', () => void run(async () => {
    const file = $('subtitle-file').files[0]
    if (!file) return
    if (file.size > 2 * 1024 * 1024) throw new Error('Choose a subtitle file under 2 MB.')
    const parsed = readCues(await file.text())
    const session = await account()
    if (session.server !== DEFAULT_SERVER) await loadCues(parsed)
    else await withKelmaSubtitleJob(session, async (job) => {
      const { source } = await subtitleSource(job)
      dialogStatus('Saving subtitles to your Kelma library…')
      await saveLibrarySubtitles({ token: job.token, source, srtText: cuesToSrt(parsed), signal: job.signal })
      return parsed
    })
  }, { inDialog: true }))
  $('subtitle-cue').addEventListener('change', () => selectLine())

  async function useVideo(action) {
    const line = cue()
    const tab = overlay.tabId === undefined
      ? (await api.tabs.query({ active: true, currentWindow: true }))[0]
      : await api.tabs.get(overlay.tabId)
    if (!line || !tab?.id) throw new Error('Select a subtitle line and open the video tab.')
    let result
    try {
      const [response] = await api.scripting.executeScript({
        target: { tabId: tab.id }, func: videoAction, args: [action, { start: line.start, end: line.end }]
      })
      result = response?.result
    } catch {
      throw new Error('Could not access the player. Click the Kelma toolbar button again on the video tab.')
    }
    if (!result || result.error) throw new Error(result?.error || 'No video response.')
    if (action === 'capture') {
      scene = result
      if (result.warnings?.length) status(result.warnings.join(' '))
    } else {
      status('Paused at the subtitle line.')
    }
  }
  $('seek-cue').addEventListener('click', () => void run(() => useVideo('seek')))
  $('capture-cue').addEventListener('click', () => void run(async () => {
    scene = {}
    status('Capturing the line…')
    await useVideo('capture')
  }))

  function renderAttachments() {
    const captured = [scene.image && 'screenshot', scene.audio && 'scene audio'].filter(Boolean)
    const ai = [generated.image && 'AI image', generated.speech && 'AI audio'].filter(Boolean)
    const items = [...captured, ...ai]
    $('media-summary').textContent = items.length ? `Attached: ${items.join(', ')}.` : 'No media attached.'
    $('remove-capture').hidden = !captured.length
    $('remove-generated').hidden = !ai.length
    $('remove-capture').disabled = $('remove-generated').disabled = busy
  }

  function updateAiControls() {
    const kind = $('study-ai-task').value
    const ownKey = $('study-provider').value === 'openrouter'
    const needsKey = ownKey && !getOpenRouterKey()
    $('ai-model-settings').hidden = !ownKey
    $('ai-voice').hidden = kind !== 'speech'
    $('ai-languages').hidden = kind === 'image' || (ownKey && kind === 'speech')
    $('ai-target-language').hidden = kind !== 'translation'
    $('ai-key-settings').hidden = !needsKey
    $('study-generate').disabled = needsKey
    $('study-generate').textContent = AI_ACTIONS[kind]
    $('study-provider-status').textContent = needsKey ? 'Add or unlock your OpenRouter key to use your own credits.'
      : ownKey ? 'OpenRouter bills your key directly.' : 'Uses your Kelma AI settings and allowance.'
  }

  async function refreshAi() {
    const stored = await storeGet([KEYS.server, KEYS.syncToken, KEYS.kelmaToken])
    const syncToken = stored[KEYS.syncToken]
    hosted = Boolean(syncToken) && stored[KEYS.server] === DEFAULT_SERVER
    const canUseKelma = hosted && Boolean(stored[KEYS.kelmaToken])
    const kelmaOption = $('study-provider').options[0]
    kelmaOption.hidden = kelmaOption.disabled = !canUseKelma
    $('study-ai').hidden = !syncToken
    if (syncToken !== lastAiSession) {
      generated = {}
      scene = {}
      cloudUploads = new WeakMap()
      $('subtitle-media-file').value = ''
      if (lastAiSession) {
        $('study-form').reset()
        $('subtitle-cue').replaceChildren()
        $('subtitle-file').value = ''
        dialog.querySelector('input[value="upload"]').checked = true
        cues = []
        editorOpen = false
        playingIndex = -1
        overlay.hide()
        overlayStatus('Open Kelma from the toolbar on your video tab, then add subtitles.')
        if (dialog.open) dialog.close()
        aiRequest?.abort()
        subtitleRequest?.abort()
      }
      $('study-provider').value = canUseKelma ? 'kelma' : 'openrouter'
      lastAiSession = syncToken
    } else if (!canUseKelma) {
      $('study-provider').value = 'openrouter'
    }
    updateAiControls()
    render()
  }

  $('stop-subtitle-wait').addEventListener('click', () => subtitleRequest?.abort())
  $('generate-subtitles').addEventListener('click', () => void run(async () => {
    const method = $('subtitle-method').value
    const model = method === 'speech' ? $('subtitle-model').value : ''
    const entered = $('subtitle-language').value.trim().toLowerCase()
    const language = (model || entered === 'auto') ? '' : entered
    if (language && !/^[a-z]{2,3}$/.test(language)) throw new Error('Enter a language code such as ja, de, or es, or leave it blank.')
    const languageName = language ? new Intl.DisplayNames(['en'], { type: 'language' }).of(language) : ''
    await withKelmaSubtitleJob(await account(), async (job) => {
      const { token, tab, file, signal } = job
      if (!file && !youtubeSource(tab?.url)) throw new Error('Open a YouTube video or choose a local media file.')
      const { source, cloudId } = await subtitleSource(job)
      dialogStatus('Saving video to your Kelma library…')
      await ensureLibrarySource({ token, source, signal })
      dialogStatus('Generating subtitles…')
      const text = await generateKelmaSubtitles({
        token, address: tab?.url, cloudId, method, language, languageName, model, signal,
        onProgress({ message, progress }) {
          dialogStatus(Number.isFinite(progress) ? `${progress}% · ${message}` : message)
        }
      })
      return readCues(text)
    })
  }, { inDialog: true }))

  async function generate(kind) {
    const provider = $('study-provider').value
    const session = await account()
    const stored = await storeGet([KEYS.kelmaToken])
    // Do not use a hosted credential when signed in to a third-party server.
    const token = provider === 'kelma'
      ? (session.server === DEFAULT_SERVER ? stored[KEYS.kelmaToken] : undefined)
      : getOpenRouterKey()
    const source = $('study-front').value
    const originalBack = $('study-back').value
    const ai = new AbortController()
    aiRequest = ai
    const action = $('study-generate')
    let result
    try {
      action.textContent = 'Working…'
      status('Generating…')
      result = await generateStudyAi({
        kind, provider, token, text: source, from: $('study-from').value, to: $('study-to').value,
        model: $('study-model').value, voice: $('study-voice').value, signal: ai.signal
      })
    } finally {
      aiRequest = undefined
      updateAiControls()
    }
    if (ai.signal.aborted || (await account()).token !== session.token || $('study-front').value !== source ||
        (kind === 'translation' && $('study-back').value !== originalBack)) {
      throw new Error('Generation was canceled or the card changed. Output was not attached.')
    }
    if (result.kind === 'translation') {
      $('study-back').value = result.text
      status('Translation added to the back. Review it before saving.')
    } else {
      generated[result.kind] = result
      status('Generated media added to the card.')
    }
  }

  $('study-provider').addEventListener('change', updateAiControls)
  $('study-ai-task').addEventListener('change', () => {
    $('study-model').value = aiModels.get($('study-ai-task').value) || ''
    updateAiControls()
  })
  $('study-model').addEventListener('input', () => aiModels.set($('study-ai-task').value, $('study-model').value))
  $('ai-key-settings').addEventListener('click', openKeySettings)
  $('study-generate').addEventListener('click', async () => {
    const kind = $('study-ai-task').value
    if (kind === 'translation' && $('study-back').value.trim() && !await confirmAction({
      title: 'Replace the card back?', detail: 'The translation will replace what you’ve entered on the back.', action: 'Translate'
    })) return
    void run(() => generate(kind))
  })
  $('remove-capture').addEventListener('click', () => { scene = {}; render() })
  $('remove-generated').addEventListener('click', () => { generated = {}; render() })

  async function sendPending(row, session) {
    if (row.owner !== session.owner) throw new Error('This card belongs to another sync account.')
    status('Saving card to KelmaSync…')
    const result = await syncStudyCard(session.server, session.token, row.card)
    await storeRemove(pendingKey)
    status(`Saved to ${result.deck_name || row.card.deck_name}.`)
  }

  function withPendingLock(work) {
    return navigator.locks.request(pendingKey, async () => {
      const session = await account()
      const row = (await storeGet(pendingKey))[pendingKey]
      return work(row, session)
    })
  }

  $('study-form').addEventListener('submit', event => {
    event.preventDefault()
    void run(() => withPendingLock(async (row, session) => {
      if (row) throw new Error('Retry or discard the existing pending card first.')
      const card = createStudyCard({ deck: $('study-deck').value, front: $('study-front').value, back: $('study-back').value, scene, generated })
      const entry = { owner: session.owner, card }
      await storeSet({ [pendingKey]: entry })
      scene = {}
      generated = {}
      $('study-front').value = ''
      $('study-back').value = ''
      await sendPending(entry, session)
    }))
  })
  $('retry-card').addEventListener('click', () => void run(() => withPendingLock(async (row, session) => {
    if (row) await sendPending(row, session)
  })))
  $('discard-card').addEventListener('click', async () => {
    if (!await confirmAction({ title: 'Discard the pending card?', detail: 'This removes the local retry. If KelmaSync already received the card, it won’t be deleted there.', action: 'Discard', danger: true })) return
    void run(() => withPendingLock(async (row, session) => {
      if (row?.owner === session.owner) await storeRemove(pendingKey)
    }))
  })
  api.storage.onChanged.addListener(changes => {
    if (changes[pendingKey] || changes[KEYS.syncToken]) void refreshPending().catch(() => {})
    if (changes[KEYS.syncToken] || changes[KEYS.kelmaToken]) void refreshAi().catch(() => {})
  })
  void refreshPending().catch(() => {})
  void refreshAi().catch(() => {})
  return { updateAiControls, cancelAi: () => aiRequest?.abort() }
}
