import { videoAction } from './lib/scene.js'
import { DEFAULT_SERVER } from './lib/server-url.js'
import { generateStudyAi } from './lib/study-ai.js'
import { generateKelmaSubtitles, youtubeSource } from './lib/kelma-subtitles.js'
import { ensureLibrarySource, libraryLink, saveLibrarySubtitles, uploadLibraryVideo } from './lib/kelma-library.js'
import { createOverlayBridge } from './lib/overlay-bridge.js'
import { KEYS, storeGet, storeRemove, storeSet } from './lib/store.js'
import { createStudyCard } from './lib/study-card.js'
import { cuesToSrt, parseSubtitles } from './lib/subtitles.js'
import { syncStudyCard } from './lib/sync-client.js'

const api = globalThis.browser ?? globalThis.chrome
const pendingKey = 'lle.pendingStudyCard'
const $ = id => document.getElementById(id)

async function account() {
  const stored = await storeGet([KEYS.server, KEYS.syncUser, KEYS.syncToken])
  const server = stored[KEYS.server]
  const user = stored[KEYS.syncUser]
  const token = stored[KEYS.syncToken]
  if (!server || !user || !token) throw new Error('Sign in to KelmaSync first.')
  return { owner: JSON.stringify([server, user.trim().toLowerCase()]), server, token }
}

export function wireStudyPanel({ getOpenRouterKey }) {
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
        overlayStatus(message.found ? `${cues.length} lines loaded · showing on video` : 'Waiting for a video in this tab…')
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
    $('open-subtitles').disabled = busy
    $('toggle-overlay').disabled = busy || !cues.length
    $('toggle-overlay').textContent = overlay.tabId === undefined ? 'Show on video' : 'Hide on video'
    $('use-playing-line').hidden = playingIndex < 0
    $('use-playing-line').disabled = busy
    $('subtitle-file').disabled = busy
    $('subtitle-media-file').disabled = busy
    $('subtitle-cue').disabled = busy || !cues.length
    for (const id of ['seek-cue', 'capture-cue']) $(id).disabled = busy || !cue()
    $('save-card').disabled = busy || pending
    $('study-ai-controls').disabled = busy
    $('subtitle-generation-controls').disabled = busy
    $('stop-subtitle-wait').hidden = !subtitleRequest
    $('retry-card').disabled = $('discard-card').disabled = busy
    showGenerated()
  }

  async function refreshPending() {
    const row = (await storeGet(pendingKey))[pendingKey]
    pending = Boolean(row)
    $('pending-card').hidden = !pending
    if (row) {
      const current = await account().catch(() => null)
      const own = row.owner === current?.owner
      $('pending-summary').textContent = own
        ? `A card for ${row.card.deck_name} is saved locally. Retry sends the same card, not a copy.`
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
    status('')
    try {
      await work()
    } catch (error) {
      const output = inDialog && dialog.open ? $('subtitles-dialog-error') : $('study-error')
      output.textContent = error.message || 'The operation failed.'
      output.hidden = false
    } finally {
      busy = false
      await refreshPending().catch(() => render())
    }
  }

  function selectLine(text = cue()?.text) {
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

  async function loadCues(text, tab) {
    const parsed = parseSubtitles(text).slice(0, 10_000)
    if (!parsed.length) throw new Error('No subtitle lines found. Try an SRT or WebVTT file.')
    cues = parsed
    const fragment = document.createDocumentFragment()
    for (const [index, line] of cues.entries()) {
      fragment.append(new Option(`${Math.floor(line.start / 60)}:${String(Math.floor(line.start % 60)).padStart(2, '0')} · ${line.text.slice(0, 150)}`, index))
    }
    $('subtitle-cue').replaceChildren(fragment)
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

  $('open-subtitles').addEventListener('click', () => {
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
  const libraryStatus = text => { $('subtitle-library-status').textContent = text }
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
      libraryStatus('Uploading video to your Kelma library…')
      video = await uploadLibraryVideo({ token, file, signal, onProgress: libraryStatus })
      cloudUploads.set(file, video)
    }
    return { cloudId: video.id, source: { kind: 'url', value: `cloud:${video.id}`, label: video.title || file.name, durationSec: video.durationSec } }
  }

  $('subtitle-file').addEventListener('change', () => void run(async () => {
    const file = $('subtitle-file').files[0]
    if (!file) return
    $('subtitle-file').value = ''
    if (file.size > 2 * 1024 * 1024) throw new Error('Choose a subtitle file under 2 MB.')
    const text = await file.text()
    const session = await account()
    if (session.server !== DEFAULT_SERVER) { await loadCues(text); return }
    const parsed = parseSubtitles(text)
    if (!parsed.length) throw new Error('No subtitle lines found. Try an SRT or WebVTT file.')
    const token = await librarySession(session)
    const [tab] = await api.tabs.query({ active: true, currentWindow: true })
    const controller = new AbortController()
    subtitleRequest = controller
    render()
    try {
      const { source } = await subtitleSource({ token, tab, file: $('subtitle-media-file').files[0], signal: controller.signal })
      libraryStatus('Saving subtitles to your Kelma library…')
      await saveLibrarySubtitles({ token, source, srtText: cuesToSrt(parsed), signal: controller.signal })
      if ((await account()).token !== session.token || controller.signal.aborted) return
      libraryStatus('Saved to your Kelma library.')
      await loadCues(text, await currentVideoTab(tab))
      status('Video and subtitles saved to your Kelma library.')
    } catch (error) {
      libraryStatus(controller.signal.aborted ? 'Stopped waiting. Check your Kelma library before retrying.' : '')
      if (!controller.signal.aborted) throw error
    } finally {
      subtitleRequest = undefined
    }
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
      const items = [result.image && 'screenshot', result.audio && 'audio'].filter(Boolean)
      status([items.length ? `Attached ${items.join(' and ')}.` : 'No media attached.', ...(result.warnings || [])].join(' '))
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

  function showGenerated() {
    const items = [generated.image && 'image', generated.speech && 'speech'].filter(Boolean)
    $('generated-attachments').hidden = !items.length
    $('generated-summary').textContent = items.length ? `Attached generated ${items.join(' and ')}.` : ''
  }

  function showProvider() {
    const ownKey = $('study-provider').value === 'openrouter'
    $('openrouter-models').hidden = !ownKey
    $('study-provider-status').textContent = ownKey
      ? 'Unlock your personal key in Settings before generating. OpenRouter bills your account.'
      : 'Uses your Kelma account’s AI settings and applicable usage limits.'
  }

  async function refreshAi() {
    const stored = await storeGet([KEYS.server, KEYS.syncToken, KEYS.kelmaToken])
    const syncToken = stored[KEYS.syncToken]
    const hosted = stored[KEYS.server] === DEFAULT_SERVER
    const kelmaOption = $('study-provider').options[0]
    kelmaOption.hidden = !hosted
    kelmaOption.disabled = !hosted
    $('study-ai').hidden = !syncToken
    $('kelma-subtitles').hidden = !syncToken || !hosted
    $('subtitle-library-options').hidden = !syncToken || !hosted
    if (syncToken !== lastAiSession) {
      generated = {}
      scene = {}
      cloudUploads = new WeakMap()
      $('subtitle-media-file').value = ''
      if (lastAiSession) {
        $('study-form').reset()
        $('subtitle-cue').replaceChildren()
        cues = []
        playingIndex = -1
        overlay.hide()
        overlayStatus('No subtitles loaded.')
        if (dialog.open) dialog.close()
        aiRequest?.abort()
        subtitleRequest?.abort()
      }
      $('study-provider').value = hosted && stored[KEYS.kelmaToken] ? 'kelma' : 'openrouter'
      lastAiSession = syncToken
    } else if (!hosted) {
      $('study-provider').value = 'openrouter'
    }
    showProvider()
    if (hosted && !stored[KEYS.kelmaToken]) {
      $('study-provider-status').textContent = 'Kelma AI isn’t connected. Sign out and back in to reconnect, or use an unlocked OpenRouter key.'
    }
    render()
  }

  $('subtitle-method').addEventListener('change', () => {
    $('subtitle-model-label').hidden = $('subtitle-method').value === 'picture'
  })
  $('stop-subtitle-wait').addEventListener('click', () => subtitleRequest?.abort())
  $('generate-subtitles').addEventListener('click', () => void run(async () => {
    const message = $('subtitle-generation-status')
    message.textContent = ''
    const session = await account()
    const token = await librarySession(session)
    const method = $('subtitle-method').value
    const entered = $('subtitle-language').value.trim().toLowerCase()
    const language = entered === 'auto' ? '' : entered
    if (language && !/^[a-z]{2,3}$/.test(language)) throw new Error('Enter a language code such as ja, de, or es, or leave it blank.')
    const languageName = language ? new Intl.DisplayNames(['en'], { type: 'language' }).of(language) : ''
    const file = $('subtitle-media-file').files[0]
    const [tab] = await api.tabs.query({ active: true, currentWindow: true })
    if (!file && !youtubeSource(tab?.url)) throw new Error('Open a YouTube video in the active tab, or choose a local media file.')
    const controller = new AbortController()
    subtitleRequest = controller
    render()
    message.textContent = 'Saving video to your Kelma library…'
    try {
      const { source, cloudId } = await subtitleSource({ token, tab, file, signal: controller.signal })
      await ensureLibrarySource({ token, source, signal: controller.signal })
      libraryStatus('Video saved to your Kelma library.')
      const text = await generateKelmaSubtitles({
        token, address: tab?.url, cloudId, method, language, languageName,
        model: $('subtitle-model').value, signal: controller.signal,
        onProgress({ message: update, progress }) {
          message.textContent = Number.isFinite(progress) ? `${progress}% · ${update}` : update
        }
      })
      if ((await account()).token !== session.token || controller.signal.aborted) return
      await loadCues(text, await currentVideoTab(tab))
      message.textContent = `Loaded ${cues.length} subtitle lines. Pick one below.`
      status('Video and subtitles saved to your Kelma library.')
    } catch (error) {
      message.textContent = controller.signal.aborted ? 'Stopped waiting. Kelma may still finish the job.' : ''
      if (!controller.signal.aborted) throw error
    } finally {
      subtitleRequest = undefined
    }
  }, { inDialog: true }))

  async function generate(kind) {
    const provider = $('study-provider').value
    const session = await account()
    const stored = await storeGet([KEYS.kelmaToken])
    // Do not use a hosted credential when signed in to a third-party server.
    const token = provider === 'kelma'
      ? (session.server === DEFAULT_SERVER ? stored[KEYS.kelmaToken] : undefined)
      : getOpenRouterKey()
    const modelField = { translation: 'study-text-model', image: 'study-image-model', speech: 'study-speech-model' }[kind]
    const source = $('study-front').value
    const originalBack = $('study-back').value
    const ai = new AbortController()
    aiRequest = ai
    let result
    try {
      status('Generating…')
      result = await generateStudyAi({
        kind, provider, token, text: source, from: $('study-from').value, to: $('study-to').value,
        model: $(modelField).value, voice: $('study-voice').value, signal: ai.signal
      })
    } finally {
      aiRequest = undefined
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

  $('study-provider').addEventListener('change', showProvider)
  for (const [id, kind] of [['study-translate', 'translation'], ['study-image', 'image'], ['study-speech', 'speech']]) {
    $(id).addEventListener('click', () => {
      if (kind === 'translation' && $('study-back').value.trim() && !window.confirm('Replace the current card back with the translation?')) return
      void run(() => generate(kind))
    })
  }
  $('remove-generated').addEventListener('click', () => { generated = {}; render() })

  async function sendPending(row, session) {
    if (row.owner !== session.owner) throw new Error('This card belongs to another sync account.')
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
  $('discard-card').addEventListener('click', () => {
    if (!window.confirm('Discard the locally saved retry? A card the server already received will not be deleted.')) return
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
  return () => { aiRequest?.abort() }
}
