import { videoAction } from './lib/scene.js'
import { KEYS, storeGet, storeRemove, storeSet } from './lib/store.js'
import { createStudyCard } from './lib/study-card.js'
import { parseSubtitles } from './lib/subtitles.js'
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

export function wireStudyPanel() {
  let cues = []
  let scene = {}
  let busy = false
  let pending = false
  const cue = () => cues[$('subtitle-cue').selectedIndex]
  const status = text => { $('study-status').textContent = text }
  function render() {
    $('subtitle-file').disabled = busy
    $('subtitle-cue').disabled = busy || !cues.length
    for (const id of ['seek-cue', 'capture-cue']) $(id).disabled = busy || !cue()
    $('save-card').disabled = busy || pending
    $('retry-card').disabled = $('discard-card').disabled = busy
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

  async function run(work) {
    if (busy) return
    busy = true
    render()
    $('study-error').hidden = true
    status('')
    try {
      await work()
    } catch (error) {
      $('study-error').textContent = error.message || 'The operation failed.'
      $('study-error').hidden = false
    } finally {
      busy = false
      await refreshPending().catch(() => render())
    }
  }

  function selectLine() {
    scene = {}
    $('study-front').value = cue()?.text.slice(0, 4000) || ''
    status('')
    render()
  }

  $('subtitle-file').addEventListener('change', () => void run(async () => {
    const file = $('subtitle-file').files[0]
    if (!file) return
    if (file.size > 2 * 1024 * 1024) throw new Error('Choose a subtitle file under 2 MB.')
    cues = parseSubtitles(await file.text()).slice(0, 10_000)
    const fragment = document.createDocumentFragment()
    for (const [index, line] of cues.entries()) {
      fragment.append(new Option(`${Math.floor(line.start / 60)}:${String(Math.floor(line.start % 60)).padStart(2, '0')} · ${line.text.slice(0, 150)}`, index))
    }
    $('subtitle-cue').replaceChildren(fragment)
    selectLine()
    if (!cues.length) throw new Error('No subtitle lines found. Try an SRT or WebVTT file.')
  }))
  $('subtitle-cue').addEventListener('change', selectLine)

  async function useVideo(action) {
    const line = cue()
    const [tab] = await api.tabs.query({ active: true, currentWindow: true })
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
      const card = createStudyCard({ deck: $('study-deck').value, front: $('study-front').value, back: $('study-back').value, scene })
      const entry = { owner: session.owner, card }
      await storeSet({ [pendingKey]: entry })
      scene = {}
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
  })
  void refreshPending().catch(() => {})
}
