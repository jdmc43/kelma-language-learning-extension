import { storeGet, storeRemove, storeSet } from './store.js'

const api = globalThis.browser ?? globalThis.chrome
const PORT = 'kelma-subtitle-overlay'

export function createOverlayBridge({ onMessage, onDisconnect }) {
  let port
  let tabId
  let generation = 0

  function hide() {
    generation++
    const current = port
    port = undefined
    tabId = undefined
    current?.disconnect()
  }

  async function show(cues, tab) {
    hide()
    const attempt = generation
    if (!tab) [tab] = await api.tabs.query({ active: true, currentWindow: true })
    if (!tab?.id) throw new Error('Open Kelma from the toolbar on the tab with your video.')
    let hostname
    try { hostname = new URL(tab.url).hostname } catch { /* activeTab access is not available */ }
    if (!hostname) throw new Error('Click the Kelma toolbar icon on the video tab to give it access.')
    const positionKey = `lle.subtitlePosition:${hostname}`
    const position = (await storeGet(positionKey))[positionKey] || null
    try {
      await api.scripting.executeScript({ target: { tabId: tab.id }, files: ['subtitle-overlay.js'] })
    } catch {
      throw new Error('Could not open the overlay. Click the Kelma toolbar icon on a regular video page and try again.')
    }
    if (attempt !== generation) return false
    const current = api.tabs.connect(tab.id, { name: PORT, frameId: 0 })
    port = current
    tabId = tab.id
    current.onMessage.addListener(message => {
      if (port !== current) return
      if (message?.type === 'position') {
        const value = message.position
        if (value === null) void storeRemove(positionKey).catch(() => {})
        else if ([value?.x, value?.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) {
          void storeSet({ [positionKey]: { x: value.x, y: value.y } }).catch(() => {})
        }
      } else {
        onMessage(message)
      }
    })
    current.onDisconnect.addListener(() => {
      if (port !== current) return
      port = undefined
      tabId = undefined
      onDisconnect()
    })
    current.postMessage({ type: 'track', cues, position })
    return true
  }

  return { show, hide, get tabId() { return tabId } }
}
