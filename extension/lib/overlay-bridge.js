import { storeGet, storeRemove, storeSet } from './store.js'

const api = globalThis.browser ?? globalThis.chrome
const PORT = 'kelma-subtitle-overlay'
const SCENE_TIMEOUT_MS = 50_000

export class SiteAccessError extends Error {
  /** @param {string[]} origins the page's site and, for a player in a frame, the player's */
  constructor(origins) {
    super('Kelma needs access to this site to show subtitles on its video.')
    this.origins = [].concat(origins).filter(Boolean)
    this.origin = this.origins[0]
  }
}

function originOf(url) {
  try {
    const { protocol, host } = new URL(url)
    return /^https?:$/.test(protocol) ? `${protocol}//${host}` : ''
  } catch { return '' }
}

/** A site's access pattern: by its host (patterns with a port don't match reliably). */
export function sitePattern(origin) {
  try {
    const { protocol, hostname } = new URL(origin)
    return `${protocol}//${hostname}/*`
  } catch { return '' }
}

/** Whether Kelma may access a site. */
export const hasSiteAccess = origin => api.permissions.contains({ origins: [sitePattern(origin)] }).catch(() => false)

/** Every site (as asbplayer asks): for tabs whose address Kelma can't even see yet. */
export const ALL_SITES = Object.freeze(['http://*/*', 'https://*/*'])
export const requestAllSites = () => api.permissions.request({ origins: [...ALL_SITES] }).catch(() => false)

/** Ask for access to sites (from a click, as browsers require). */
export function requestSiteAccess(origins) {
  return api.permissions.request({ origins: [].concat(origins).map(sitePattern).filter(Boolean) }).catch(() => false)
}

// Run in every frame Kelma may access: how prominent its video is, and (in the
// page) the players in frames of other sites. Self-contained.
function probeVideo() {
  const area = element => { const rect = element.getBoundingClientRect(); return Math.max(0, rect.width) * Math.max(0, rect.height) }
  const videos = [...document.querySelectorAll('video')].filter(video => area(video) > 0)
  videos.sort((a, b) => Number(!b.paused) - Number(!a.paused) || area(b) - area(a))
  const best = videos[0]
  const frames = window === window.top
    ? [...document.querySelectorAll('iframe[src]')].filter(frame => area(frame) >= 200 * 120).map(frame => {
      try { return { origin: new URL(frame.src, location.href).origin, area: area(frame) } } catch { return null }
    }).filter(frame => frame && /^https?:/.test(frame.origin) && frame.origin !== location.origin)
    : []
  return { video: best ? { area: area(best), playing: !best.paused } : null, frames }
}

// The frame that shows the page's main video (0: the page itself), or the
// sites of players in frames Kelma can't see into yet.
/** Kelma's own player (player.html): a video file from the learner's computer. */
export const isPlayerPage = url => String(url || '').startsWith(api.runtime.getURL('player.html'))

export async function videoFrame(tabId) {
  const results = await api.scripting.executeScript({ target: { tabId, allFrames: true }, func: probeVideo }).catch(() => [])
  const withVideo = results.filter(result => result?.result?.video)
    .sort((a, b) => Number(b.result.video.playing) - Number(a.result.video.playing) || b.result.video.area - a.result.video.area)
  const top = results.find(result => result.frameId === 0)?.result
  if (withVideo.length && (withVideo[0].frameId === 0 || !top?.video || withVideo[0].result.video.playing || withVideo[0].result.video.area > top.video.area)) {
    return { frameId: withVideo[0].frameId, video: true }
  }
  if (top?.video) return { frameId: 0, video: true }
  // No video Kelma can see: a player in another site's frame needs access to that site.
  const blocked = []
  for (const frame of (top?.frames || []).sort((a, b) => b.area - a.area)) {
    if (blocked.includes(frame.origin)) continue
    if (!(await hasSiteAccess(frame.origin))) blocked.push(frame.origin)
  }
  return { frameId: 0, blocked: blocked.slice(0, 3) }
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

  async function inject(tab, frameId) {
    const target = { tabId: tab.id, frameIds: [frameId] }
    // The media tap in the page's own world keeps what the player downloads from now on.
    await api.scripting.executeScript({ target, files: ['media-tap.js', 'page-player.js'], world: 'MAIN' }).catch(() => {})
    await api.scripting.executeScript({ target, files: ['scene-buffer.js', 'subtitle-overlay.js'] })
  }

  async function show(cues, tab, { lang = '', states = {}, lemmas = [], phrases = {}, roman, translations = {}, readings = {}, options = {}, splits = {} } = {}) {
    hide()
    const attempt = generation
    if (!tab) [tab] = await api.tabs.query({ active: true, currentWindow: true })
    if (!tab?.id) throw new Error('Open Kelma on the tab with your video.')
    // Kelma's player has the line's scripts already, and is reached by name.
    const player = isPlayerPage(tab.url)
    const origin = player ? '' : originOf(tab.url)
    if (!origin && !player) throw new Error('Subtitles can be shown on regular web pages only.')
    const positionKey = `lle.subtitlePosition:${player ? 'player' : new URL(origin).hostname}`
    const position = (await storeGet(positionKey))[positionKey] || null
    let frameId = 0
    if (!player) {
      // The page itself must be open to Kelma; then the frame with its video.
      try {
        await api.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: () => true })
      } catch {
        throw new SiteAccessError(origin)
      }
      const found = await videoFrame(tab.id)
      if (found.blocked?.length) throw new SiteAccessError(found.blocked)
      try {
        await inject(tab, found.frameId)
      } catch {
        throw new SiteAccessError(origin)
      }
      frameId = found.frameId
    }
    if (attempt !== generation) return false
    const current = player ? api.runtime.connect({ name: `${PORT}@${tab.id}` }) : api.tabs.connect(tab.id, { name: PORT, frameId })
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
    current.postMessage({ type: 'track', cues, lang, position, states, lemmas, phrases, roman, translations, readings, options, splits })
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

  // The page's video frame gets the line's script early: a subtitle file
  // dropped on the video reaches the panel before any subtitles are shown.
  async function prepare(tab, frameId = 0) {
    await inject(tab, frameId).catch(() => {})
  }

  return {
    show,
    prepare,
    hide,
    scene,
    // The words' learning states, and the words that would be a new lemma.
    states: (states, lemmas = [], phrases = {}) => post({ type: 'states', states, lemmas, phrases }),
    // Playback options (auto-pause, pause on tap, speed, timing, translation line).
    options: options => post({ type: 'options', options }),
    // Live subtitles: hear the video (or stop), finished lines, the line being heard.
    listen: on => post({ type: 'listen', on }),
    append: cues => post({ type: 'append', cues }),
    partial: cue => post({ type: 'partial', cue }),
    // The inspector inside the page in fullscreen (null: none).
    inspector: view => post({ type: 'inspector', view }),
    // Reading aids for words (text -> parts), as they arrive.
    readings: map => post({ type: 'readings', map }),
    // Translations of lines (cue index -> text), as they arrive.
    translations: map => post({ type: 'translations', map }),
    // Romanization: a new mode ('off' | 'both' | 'romanized') and/or more words.
    roman: ({ mode, map }) => post({ type: 'roman', mode, map }),
    visible: visible => post({ type: 'visible', visible }),
    seek: (time, play = false) => post({ type: 'seek', time, play }),
    /** The video's audio tracks come back as an 'audio-tracks' message. */
    audioTracks: () => post({ type: 'audio-tracks' }),
    setAudioTrack: track => post({ type: 'set-audio-track', track }),
    pause: () => post({ type: 'pause' }),
    play: () => post({ type: 'play' }),
    get tabId() { return tabId },
    get connected() { return Boolean(port) }
  }
}
