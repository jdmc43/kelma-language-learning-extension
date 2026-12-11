// The background half of the bridge to Kelma's website (kelma-bridge.js runs
// on its pages), as in Kelma Media Helper: the learner's Kelma session for Kelma
// shown inside the extension, the assistant's downloads from sites the learner
// approves, "Use this scene" on Immersion's YouTube player, and media the
// learner chose to save from This page.
import {
  CHUNK_BYTES, SUBTITLE_ONLY_BYTES, byteLimit, checkUrl, kelmaPage, looksLikeMedia, rangeHeader, referrerFor
} from './media-policy.js'

const api = globalThis.browser ?? globalThis.chrome
const VERSION = api.runtime.getManifest().version
const pendingApprovals = new Map()

const senderOrigin = sender => sender?.origin || (sender?.url ? new URL(sender.url).origin : '')
const hasAccess = pattern => api.permissions.contains({ origins: [pattern] }).catch(() => false)

function base64(bytes) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

// A small window asks the learner to allow the site (or all sites). True once
// access is granted; false when declined or closed. Firefox for Android has no
// windows: the page opens as a tab there.
async function requestAccess(origin, pattern) {
  const id = crypto.randomUUID()
  const url = api.runtime.getURL(`approve.html?id=${encodeURIComponent(id)}&origin=${encodeURIComponent(origin)}&pattern=${encodeURIComponent(pattern)}`)
  const opened = api.windows?.create
    ? { kind: 'window', id: (await api.windows.create({ url, type: 'popup', width: 440, height: 540, focused: true })).id }
    : { kind: 'tab', id: (await api.tabs.create({ url, active: true })).id }
  const removed = opened.kind === 'window' ? api.windows.onRemoved : api.tabs.onRemoved
  return new Promise(resolve => {
    const finish = granted => {
      if (!pendingApprovals.has(id)) return
      pendingApprovals.delete(id)
      removed.removeListener(onRemoved)
      clearTimeout(timer)
      resolve(granted)
    }
    const onRemoved = closed => { if (closed === opened.id) hasAccess(pattern).then(finish, () => finish(false)) }
    const timer = setTimeout(() => finish(false), 3 * 60_000)
    pendingApprovals.set(id, finish)
    removed.addListener(onRemoved)
  })
}

// Many video servers answer only requests from their own pages: the page the
// media was found on goes as the Referer (and Origin), for this request only.
async function withReferrer(url, referrer, run) {
  const rules = api.declarativeNetRequest
  if (!referrer || !rules?.updateSessionRules) return run()
  const id = 1 + Math.floor(Math.random() * 2_000_000_000)
  const added = await rules.updateSessionRules({
    addRules: [{
      id,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [
          { header: 'referer', operation: 'set', value: referrer },
          { header: 'origin', operation: 'set', value: new URL(referrer).origin }
        ]
      },
      condition: { requestDomains: [new URL(url).hostname], tabIds: [-1] }
    }]
  }).then(() => true, () => false)
  try {
    return await run()
  } finally {
    if (added) await rules.updateSessionRules({ removeRuleIds: [id] }).catch(() => {})
  }
}

async function download(port, request) {
  const subtitles = request.kind === 'subtitles'
  const checked = checkUrl(request.url, { subtitles })
  if (!checked.ok) return port.postMessage({ type: 'error', code: checked.code, message: checked.message })
  if (!(await hasAccess(checked.pattern)) && !(await requestAccess(checked.origin, checked.pattern))) {
    return port.postMessage({ type: 'error', code: 'permission_denied', message: `Downloads from ${new URL(checked.url).hostname} weren’t allowed.` })
  }
  return withReferrer(checked.url, referrerFor(request.referrer), () => transfer(port, request, checked))
}

async function transfer(port, request, checked) {
  const controller = new AbortController()
  port.onDisconnect.addListener(() => controller.abort())
  const headers = {}
  const range = rangeHeader(request.range)
  if (range) headers.Range = range
  let response
  try {
    response = await fetch(checked.url, { credentials: 'omit', cache: 'no-store', redirect: 'follow', referrerPolicy: 'no-referrer', headers, signal: controller.signal })
  } catch {
    if (controller.signal.aborted) return undefined
    return port.postMessage({ type: 'error', code: 'network', message: 'The download failed. The site may be down, or it redirected to another site that needs approval.' })
  }
  const final = checkUrl(response.url || checked.url, { subtitles: request.kind === 'subtitles' })
  if (!final.ok) {
    controller.abort()
    return port.postMessage({ type: 'error', code: final.code, message: `The link redirected somewhere that isn’t allowed: ${final.message}` })
  }
  const subtitlesOnly = checked.subtitlesOnly || final.subtitlesOnly
  const limit = subtitlesOnly ? Math.min(byteLimit(request.maxBytes), SUBTITLE_ONLY_BYTES) : byteLimit(request.maxBytes)
  if (subtitlesOnly && /^(video|audio)\//i.test(response.headers.get('content-type') || '')) {
    controller.abort()
    return port.postMessage({ type: 'error', code: 'streaming_service', message: 'Videos from streaming services are protected and cannot be downloaded.' })
  }
  const declared = Number(response.headers.get('content-length'))
  port.postMessage({
    type: 'meta', status: response.status, ok: response.ok, finalUrl: response.url || checked.url,
    contentType: response.headers.get('content-type') || '', contentLength: Number.isFinite(declared) ? declared : null
  })
  if (!response.ok) return port.postMessage({ type: 'error', code: 'http', message: `The site answered ${response.status}.` })
  if (Number.isFinite(declared) && declared > limit) {
    controller.abort()
    return port.postMessage({ type: 'error', code: 'too_large', message: `The file is ${(declared / 1048576).toFixed(1)} MB; the limit is ${(limit / 1048576).toFixed(0)} MB.` })
  }
  const reader = response.body.getReader()
  let received = 0
  let pending = []
  let pendingBytes = 0
  const flush = () => {
    if (!pendingBytes) return
    const chunk = new Uint8Array(pendingBytes)
    let offset = 0
    for (const part of pending) { chunk.set(part, offset); offset += part.length }
    port.postMessage({ type: 'chunk', data: base64(chunk) })
    pending = []
    pendingBytes = 0
  }
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (subtitlesOnly && received === 0 && looksLikeMedia(value)) {
        controller.abort()
        return port.postMessage({ type: 'error', code: 'streaming_service', message: 'Videos from streaming services are protected and cannot be downloaded.' })
      }
      received += value.length
      if (received > limit) {
        controller.abort()
        return port.postMessage({ type: 'error', code: 'too_large', message: `The file is larger than ${(limit / 1048576).toFixed(0)} MB.` })
      }
      pending.push(value)
      pendingBytes += value.length
      if (pendingBytes >= CHUNK_BYTES) flush()
    }
    flush()
    port.postMessage({ type: 'done', bytes: received })
  } catch {
    if (!controller.signal.aborted) port.postMessage({ type: 'error', code: 'network', message: 'The download was interrupted.' })
  }
  return undefined
}

// ---- "Use this scene" on Immersion's YouTube player ----
// A YouTube frame inside a Kelma page: the page can't read it, so the line is
// taken inside that frame (scene-buffer.js, scene-capture.js), which needs
// access to youtube.com, asked once in the same window as a download.
const YOUTUBE_EMBED = { origin: 'https://www.youtube.com', pattern: 'https://www.youtube.com/*', hosts: '^(www\\.)?youtube(-nocookie)?\\.com$', path: '^/embed/' }
const embedVideoId = value => (/^[\w-]{6,20}$/.test(String(value || '')) ? String(value) : '')

// In every frame (only YouTube's answers): a function the injected files define.
async function inFrames(tabId, files, name, request) {
  const target = { tabId, allFrames: true }
  await api.scripting.executeScript({ target, files }).catch(() => [])
  const results = await api.scripting.executeScript({ target, func: (fn, arg) => globalThis[fn]?.(arg) ?? null, args: [name, request] }).catch(() => [])
  return results.map(result => result?.result).filter(result => result !== null && result !== undefined)
}

async function armEmbeddedBuffer(tabId, videoId) {
  if (!(await hasAccess(YOUTUBE_EMBED.pattern))) return false
  const results = await inFrames(tabId, ['scene-buffer.js'], 'kelmaArmSceneBuffer', { hosts: YOUTUBE_EMBED.hosts, path: YOUTUBE_EMBED.path, videoId })
  return results.includes(true)
}

function base64Of(bytes) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

// The video's part of a screenshot of the tab (when the frame can't be read).
// Black (protected video) gives none.
async function croppedTabShot(tabId, rect) {
  try {
    const tab = await api.tabs.get(tabId)
    const shot = await api.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 85 })
    const bitmap = await createImageBitmap(await (await fetch(shot)).blob())
    const scale = bitmap.width / (tab.width || bitmap.width)
    const sx = Math.max(0, Math.round(rect.x * scale))
    const sy = Math.max(0, Math.round(rect.y * scale))
    const sw = Math.min(bitmap.width - sx, Math.round(rect.width * scale))
    const sh = Math.min(bitmap.height - sy, Math.round(rect.height * scale))
    if (sw < 32 || sh < 32) return ''
    const outScale = Math.min(1, 960 / sw)
    const canvas = new OffscreenCanvas(Math.round(sw * outScale), Math.round(sh * outScale))
    const context = canvas.getContext('2d')
    context.drawImage(bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data
    let lit = false
    for (let i = 0; i < data.length; i += 64) if (data[i] > 12 || data[i + 1] > 12 || data[i + 2] > 12) { lit = true; break }
    if (!lit) return ''
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 })
    return `data:image/jpeg;base64,${base64Of(new Uint8Array(await blob.arrayBuffer()))}`
  } catch {
    return ''
  }
}

// What a scene answer carries to the Kelma page (bounded).
const tapFiles = parts => (Array.isArray(parts) ? parts.slice(0, 4).map(part => ({ data: String(part?.data || ''), offset: Number(part?.offset) || 0 })).filter(part => part.data) : [])
const sceneAnswer = (found = {}, image = '') => ({
  image: image || found.image || '',
  audio: found.audio || '',
  audioMime: found.audioMime || '',
  video: found.video || '',
  videoMime: found.videoMime || '',
  videoLead: Number(found.videoLead) || 0,
  videoFrom: Number(found.videoFrom) || 0,
  rate: Number(found.rate) || 1,
  heardBefore: Number(found.heardBefore) || 0,
  heardAfter: Number(found.heardAfter) || 0,
  ...(tapFiles(found.tapAudio).length ? {
    lineStart: Number(found.lineStart) || 0,
    lineEnd: Number(found.lineEnd) || 0,
    tapAudio: tapFiles(found.tapAudio),
    tapAudioMime: String(found.tapAudioMime || '').slice(0, 120),
    tapHasVideo: found.tapHasVideo === true,
    tapVideo: tapFiles(found.tapVideo),
    tapVideoMime: String(found.tapVideoMime || '').slice(0, 120)
  } : {}),
  skipped: found.skipped || '',
  missing: String(found.missing || '').slice(0, 120),
  detail: String(found.detail || '').slice(0, 400)
})

async function embeddedScene(port, tabId, request) {
  const post = message => { try { port.postMessage(message) } catch {} }
  if (!(await hasAccess(YOUTUBE_EMBED.pattern))) {
    post({ type: 'status', status: 'asking' })
    if (!(await requestAccess(YOUTUBE_EMBED.origin, YOUTUBE_EMBED.pattern))) return post({ type: 'done', error: 'access' })
    post({ type: 'status', status: 'recording' })
  }
  const videoId = embedVideoId(request.videoId)
  const base = { start: Number(request.start), end: Number(request.end), hosts: YOUTUBE_EMBED.hosts, path: YOUTUBE_EMBED.path, videoId }
  // The line as the player downloaded it (played or not), else what has played
  // of it. Nothing is replayed or waited for.
  const fromBuffer = (await inFrames(tabId, ['scene-buffer.js'], 'kelmaTakeSceneBuffer', { ...base, tap: request.tap === true }))
    .find(result => result && typeof result === 'object')
  if (fromBuffer?.audio || fromBuffer?.tapAudio) return post({ type: 'done', ...sceneAnswer(fromBuffer), error: '' })
  void armEmbeddedBuffer(tabId, videoId)
  // Nothing of the line was heard: the picture of this moment only, and why.
  const found = (await inFrames(tabId, ['scene-capture.js'], 'kelmaCaptureScene', { ...base, audio: false }))
    .find(result => result && typeof result === 'object')
  if (!found) return post({ type: 'done', error: 'no-player' })
  const rect = request.rect && ['x', 'y', 'width', 'height'].every(key => Number.isFinite(Number(request.rect[key]))) ? request.rect : null
  const image = found.image || (found.frameNeeded && rect ? await croppedTabShot(tabId, rect) : '')
  return post({
    type: 'done',
    ...sceneAnswer({
      skipped: found.skipped,
      missing: found.skipped ? '' : (fromBuffer?.missing || 'this line hasn’t played since the video was opened'),
      detail: fromBuffer?.detail || 'no buffer in the player’s frame yet'
    }, image),
    error: found.error ? 'capture' : ''
  })
}

// ---- Media the learner chose to save (This page), handed once to Kelma ----
const JOB_MAX_AGE_MS = 30 * 60_000
export async function putJob(job) {
  const id = crypto.randomUUID()
  await api.storage.session.set({ [`job:${id}`]: { ...job, createdAt: Date.now() } })
  return id
}
async function takeJob(id) {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) return null
  const key = `job:${id}`
  const stored = (await api.storage.session.get(key))[key]
  await api.storage.session.remove(key)
  if (!stored || Date.now() - stored.createdAt > JOB_MAX_AGE_MS) return null
  return stored
}

/** Wires the bridge into the background worker. */
export function serveKelmaSite() {
  api.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== api.runtime.id) return undefined
    const extensionPage = String(sender.url || '').startsWith(api.runtime.getURL(''))
    if (message?.type === 'lle-approval' && extensionPage) {
      pendingApprovals.get(message.id)?.(message.granted === true)
      return undefined
    }
    if (!kelmaPage(senderOrigin(sender))) return undefined
    if (message?.type === 'kelma-take-session') {
      // Only the account the learner signed in with here (Kelma's own server).
      api.storage.local.get(['lle.kelmaToken', 'lle.kelmaUser']).then(stored => sendResponse({
        session: stored['lle.kelmaToken'] ? { token: stored['lle.kelmaToken'], user: stored['lle.kelmaUser'] || '' } : null
      }), () => sendResponse({ session: null }))
      return true
    }
    if (message?.type === 'kelma-take-job') {
      takeJob(message.id).then(job => sendResponse({ job }), () => sendResponse({ job: null }))
      return true
    }
    if (message?.type === 'kelma-scene-arm' && sender.tab?.id !== undefined) {
      armEmbeddedBuffer(sender.tab.id, embedVideoId(message.videoId)).then(armed => sendResponse({ armed }), () => sendResponse({ armed: false }))
      return true
    }
    return undefined
  })

  api.runtime.onConnect.addListener(port => {
    if (port.name === 'kelma-media-fetch') {
      if (!kelmaPage(senderOrigin(port.sender))) {
        port.postMessage({ type: 'error', code: 'not_kelma', message: 'Only Kelma pages can ask for downloads.' })
        port.disconnect()
        return
      }
      port.onMessage.addListener(message => {
        if (message?.type === 'hello') port.postMessage({ type: 'hello', version: VERSION })
        else if (message?.type === 'fetch') void download(port, message)
      })
    } else if (port.name === 'kelma-scene') {
      const tabId = port.sender?.tab?.id
      if (!kelmaPage(senderOrigin(port.sender)) || tabId === undefined) { port.disconnect(); return }
      let started = false
      port.onMessage.addListener(message => {
        // The relay pings while it waits, which keeps the worker running.
        if (message?.type !== 'scene' || started) return
        started = true
        embeddedScene(port, tabId, message).catch(() => { try { port.postMessage({ type: 'done', error: 'capture' }) } catch {} })
      })
    }
  })

  // Kelma tabs open from before an install or update get the bridge at once.
  api.runtime.onInstalled.addListener(async () => {
    const tabs = await api.tabs.query({ url: ['https://kelma.tech/*', 'https://www.kelma.tech/*', 'https://rolling.kelma.tech/*'] }).catch(() => [])
    for (const tab of tabs) {
      if (tab.id !== undefined) await api.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['kelma-bridge.js'] }).catch(() => {})
    }
  })
}
