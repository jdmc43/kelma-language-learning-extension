// The toolbar button opens Kelma beside the page and shows the learner's streak
// (Kelma accounts); Kelma's website reaches the extension through kelma-site.js.
import { serveKelmaSite } from './lib/kelma-site.js'
import { BADGE_KEY, badgeFor, badgeState } from './lib/progress-badge.js'

const api = globalThis.browser ?? globalThis.chrome
const KELMA_TOKEN = 'lle.kelmaToken'
const FETCHED_AT = 'lle.progressFetchedAt'
const REFRESH_MS = 20 * 60_000

if (api.sidePanel?.setPanelBehavior) {
  api.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {})
} else if (api.sidebarAction) {
  api.action.onClicked.addListener(() => {
    api.sidebarAction.open().catch(() => {})
  })
}

// ---- The streak on the toolbar button ----
async function showBadge(badge) {
  await api.action.setBadgeText({ text: badge.text }).catch(() => {})
  if (badge.color) await api.action.setBadgeBackgroundColor({ color: badge.color }).catch(() => {})
  await api.action.setBadgeTextColor?.({ color: '#ffffff' })?.catch?.(() => {})
  await api.action.setTitle({ title: badge.title }).catch(() => {})
}

async function rememberProgress(progress) {
  const state = badgeState(progress)
  if (!state) return
  await api.storage.local.set({ [BADGE_KEY]: state, [FETCHED_AT]: Date.now() }).catch(() => {})
  await showBadge(badgeFor(state))
}

// From Kelma at most every 20 minutes (the panel sends fresh progress itself).
async function refreshBadge({ force = false } = {}) {
  const stored = await api.storage.local.get([BADGE_KEY, KELMA_TOKEN, FETCHED_AT]).catch(() => ({}))
  const token = stored[KELMA_TOKEN]
  if (!token) return showBadge(badgeFor(null))
  if (!force && Date.now() - (Number(stored[FETCHED_AT]) || 0) < REFRESH_MS) return showBadge(badgeFor(stored[BADGE_KEY]))
  await api.storage.local.set({ [FETCHED_AT]: Date.now() }).catch(() => {})
  try {
    const response = await fetch(`https://kelma.tech/async/user/progress?utcOffsetMinutes=${-new Date().getTimezoneOffset()}`, {
      headers: { authorization: `Bearer ${token}` }, credentials: 'omit', redirect: 'error', cache: 'no-store'
    })
    if (response.ok) return rememberProgress(await response.json())
  } catch { /* offline: the last streak stays */ }
  // (Read again: the panel may have sent fresher progress meanwhile.)
  const latest = await api.storage.local.get(BADGE_KEY).catch(() => ({}))
  return showBadge(badgeFor(latest[BADGE_KEY]))
}

api.runtime.onMessage.addListener((message, sender) => {
  // Only the extension's own pages (the panel), never a page's content script.
  if (sender.id !== api.runtime.id || !String(sender.url || '').startsWith(api.runtime.getURL(''))) return undefined
  if (message?.type === 'lle-progress' && message.progress) void rememberProgress(message.progress)
  return undefined
})
api.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[KELMA_TOKEN]) return
  if (changes[KELMA_TOKEN].newValue) void refreshBadge({ force: true })
  else void api.storage.local.remove([BADGE_KEY, FETCHED_AT]).catch(() => {}).then(() => showBadge(badgeFor(null)))
})
// ---- Streaming services' subtitle tracks ----
// streaming-tracks.js in their pages from the start, in the page's own world,
// only on the services the learner gave Kelma access to (no new permission): it
// notes each episode's subtitle tracks for the panel. Prime Video also plays on
// Amazon's own sites.
const STREAMING_SITES = [
  'https://www.netflix.com/*', 'https://www.disneyplus.com/*', 'https://www.primevideo.com/*',
  ...['com', 'co.uk', 'de', 'fr', 'es', 'it', 'ca', 'co.jp', 'com.au', 'com.mx', 'com.br', 'in', 'nl'].map(tld => `https://www.amazon.${tld}/*`)
]
const STREAMING_SCRIPT = 'lle-streaming-tracks'
async function syncStreamingTracks() {
  if (!api.scripting?.registerContentScripts) return
  const allowed = []
  for (const site of STREAMING_SITES) if (await api.permissions.contains({ origins: [site] }).catch(() => false)) allowed.push(site)
  await api.scripting.unregisterContentScripts({ ids: [STREAMING_SCRIPT] }).catch(() => {})
  if (allowed.length) {
    await api.scripting.registerContentScripts([{
      id: STREAMING_SCRIPT, matches: allowed, js: ['streaming-tracks.js'], runAt: 'document_start', world: 'MAIN', allFrames: false, persistAcrossSessions: true
    }]).catch(() => {})
  }
}
void syncStreamingTracks()
api.permissions.onAdded?.addListener(() => void syncStreamingTracks())
api.permissions.onRemoved?.addListener(() => void syncStreamingTracks())

api.runtime.onStartup?.addListener(() => void refreshBadge())
api.tabs.onActivated?.addListener(() => void refreshBadge())
void refreshBadge()
serveKelmaSite()
