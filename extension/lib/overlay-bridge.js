import { storeGet, storeRemove, storeSet } from './store.js'

const api = globalThis.browser ?? globalThis.chrome
const PORT = 'kelma-subtitle-overlay'
const SCENE_TIMEOUT_MS = 50_000

export class SiteAccessError extends Error {
  constructor(origin) {
    super('Kelma needs access to this site to show subtitles on its video.')
    this.origin = origin
  }
}

function originOf(url) {
  try {
    const { protocol, host } = new URL(url)
    return /^https?:$/.test(protocol) ? `${protocol}//${host}` : ''
  } catch { return '' }
}

/** Ask for access to a site (from a click, as browsers require). */
export function requestSiteAccess(origin) {
  return api.permissions.request({ origins: [`${origin}/*`] }).catch(() => false)
}

// The panel's link to the subtitle line on one tab's video.
export function createOverlayBridge({ onMessage, onDisconnect }) {
  let port
  let tabId
  let generation = 0
  const scenes = new Map()

  function hide() {
    generation++
    const current = port
    port = undefined
    tabId = undefined
    for (const resolve of scenes.values()) resolve(null)
    scenes.clear()
    current?.disconnect()
  }

  const post = message => { try { port?.postMessage(message) } catch {} }

  async function inject(tab) {
    const target = { tabId: tab.id, frameIds: [0] }
    // The media tap in the page's own world keeps what the player downloads from now on.
    await api.scripting.executeScript({ target, files: ['media-tap.js'], world: 'MAIN' }).catch(() => {})
    await api.scripting.executeScript({ target, files: ['scene-buffer.js', 'subtitle-overlay.js'] })
  }

  async function show(cues, tab, { lang = '', states = {}, lemmas = [], roman, translations = {}, options = {} } = {}) {
    hide()
    const attempt = generation
    if (!tab) [tab] = await api.tabs.query({ active: true, currentWindow: true })
    if (!tab?.id) throw new Error('Open Kelma on the tab with your video.')
    const origin = originOf(tab.url)
    if (!origin) throw new Error('Subtitles can be shown on regular web pages only.')
    const positionKey = `lle.subtitlePosition:${new URL(origin).hostname}`
    const position = (await storeGet(positionKey))[positionKey] || null
    try {
      await inject(tab)
    } catch {
      throw new SiteAccessError(origin)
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
      } else if (message?.type === 'scene') {
        scenes.get(message.id)?.(message.result || null)
        scenes.delete(message.id)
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
    current.postMessage({ type: 'track', cues, lang, position, states, lemmas, roman, translations, options })
    return true
  }

  // The line start..end from the page's player, for a card; null when the page
  // is gone or doesn't answer.
  function scene(start, end, { tap = true } = {}) {
    if (!port) return Promise.resolve(null)
    const id = crypto.randomUUID()
    return new Promise(resolve => {
      const timer = setTimeout(() => { scenes.delete(id); resolve(null) }, SCENE_TIMEOUT_MS)
      scenes.set(id, result => { clearTimeout(timer); resolve(result) })
      post({ type: 'scene', id, start, end, tap })
    })
  }

  return {
    show,
    hide,
    scene,
    // The words' learning states, and the words that would be a new lemma.
    states: (states, lemmas = []) => post({ type: 'states', states, lemmas }),
    // Playback options (auto-pause, pause on tap, speed, timing, translation line).
    options: options => post({ type: 'options', options }),
    // The inspector inside the page in fullscreen (null: none).
    inspector: view => post({ type: 'inspector', view }),
    // Translations of lines (cue index -> text), as they arrive.
    translations: map => post({ type: 'translations', map }),
    // Romanization: a new mode ('off' | 'both' | 'romanized') and/or more words.
    roman: ({ mode, map }) => post({ type: 'roman', mode, map }),
    visible: visible => post({ type: 'visible', visible }),
    seek: (time, play = false) => post({ type: 'seek', time, play }),
    pause: () => post({ type: 'pause' }),
    play: () => post({ type: 'play' }),
    get tabId() { return tabId },
    get connected() { return Boolean(port) }
  }
}
