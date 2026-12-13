// Kelma's website and this extension (as Kelma Media Helper's content.js): Kelma
// pages find the extension, take the learner's Kelma session when they're shown
// inside the extension, have the assistant's media downloaded from sites the
// learner approves, and take "Use this scene" on Immersion's YouTube player.
// Runs only on Kelma's own pages (see the manifest). The page talks to it with
// window.postMessage; file bytes come back as transferable ArrayBuffers.
;(() => {
  if (globalThis.__kelmaBridge) return
  globalThis.__kelmaBridge = true
  const api = globalThis.browser ?? globalThis.chrome
  const VERSION = api.runtime.getManifest().version
  const PAGE = 'kelma-page'
  const HELPER = 'kelma-media-helper'
  const ports = new Map()
  // Kelma pages look for the extension synchronously, before any message.
  document.documentElement.dataset.kelmaMediaHelper = VERSION
  document.documentElement.dataset.kelmaMediaHelperFeatures = 'scene'

  // Firefox content scripts live in their own compartment: if transferring the
  // buffer is refused there, a copy goes instead.
  const reply = (id, message, transfer = []) => {
    try {
      window.postMessage({ source: HELPER, id, ...message }, location.origin, transfer)
    } catch {
      window.postMessage({ source: HELPER, id, ...message }, location.origin)
    }
  }

  function decode(data) {
    const binary = atob(data)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes
  }

  // Words saved on either side load again on the other, with kelma.tech's own
  // signal (useKnownWordsRefresh): a Kelma page saved some (the storage event its
  // other tabs get) → the panel; the panel saved some → this page, as if another
  // Kelma tab had. (The page's tab only: not frames, not the panel's own Kelma pages.)
  const WORDS_SIGNAL = 'kelmaKnownWordsChangedAt'
  let signalling = false
  if (window.top === window) {
    window.addEventListener('storage', event => {
      if (event.key !== WORDS_SIGNAL || signalling) return
      api.runtime.sendMessage({ type: 'kelma-words-changed' }).catch?.(() => {})
    })
    api.runtime.onMessage.addListener((message, sender) => {
      if (sender.id !== api.runtime.id || message?.type !== 'lle-words-changed') return undefined
      signalling = true
      try { window.dispatchEvent(new StorageEvent('storage', { key: WORDS_SIGNAL, newValue: String(Date.now()) })) } finally { signalling = false }
      return undefined
    })
  }

  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== location.origin) return
    const message = event.data
    if (!message || message.source !== PAGE || typeof message.id !== 'string') return
    if (message.type === 'hello') return reply(message.id, { type: 'hello', version: VERSION })
    if (message.type === 'session') {
      // The learner's Kelma account in this extension, for Kelma shown inside it.
      api.runtime.sendMessage({ type: 'kelma-take-session' })
        .then(response => reply(message.id, { type: 'session', session: response?.session || null }), () => reply(message.id, { type: 'session', session: null }))
      return undefined
    }
    if (message.type === 'job') {
      // Media the learner chose to save from This page (handed out once).
      api.runtime.sendMessage({ type: 'kelma-take-job', id: message.job })
        .then(response => reply(message.id, { type: 'job', job: response?.job || null }), () => reply(message.id, { type: 'job', job: null }))
      return undefined
    }
    if (message.type === 'cancel') {
      ports.get(message.id)?.disconnect()
      ports.delete(message.id)
      return undefined
    }
    if (message.type === 'scene-arm') {
      // Immersion loaded a YouTube video: keep a buffer in its player's frame.
      api.runtime.sendMessage({ type: 'kelma-scene-arm', videoId: String(message.videoId || '') })
        .then(response => reply(message.id, { type: 'scene-arm', armed: response?.armed === true }), () => reply(message.id, { type: 'scene-arm', armed: false }))
      return undefined
    }
    if (message.type === 'scene') {
      // "Use this scene" on Immersion's YouTube player, taken in its frame in the
      // background. Pinging keeps the worker running while it waits.
      const port = api.runtime.connect({ name: 'kelma-scene' })
      ports.set(message.id, port)
      const ping = setInterval(() => { try { port.postMessage({ type: 'ping' }) } catch {} }, 10_000)
      const finish = () => { clearInterval(ping); ports.delete(message.id); try { port.disconnect() } catch {} }
      port.onMessage.addListener(update => {
        if (update?.type === 'status') return reply(message.id, { type: 'scene-status', status: String(update.status || '') })
        if (update?.type !== 'done') return undefined
        const { type: _type, ...scene } = update
        reply(message.id, { type: 'scene', ...scene })
        return finish()
      })
      port.onDisconnect.addListener(() => {
        clearInterval(ping)
        if (ports.delete(message.id)) reply(message.id, { type: 'scene', error: 'disconnected' })
      })
      port.postMessage({ type: 'scene', start: Number(message.start), end: Number(message.end), videoId: String(message.videoId || ''), rect: message.rect || null, tap: message.tap === true })
      return undefined
    }
    if (message.type !== 'fetch') return undefined
    const port = api.runtime.connect({ name: 'kelma-media-fetch' })
    ports.set(message.id, port)
    port.onMessage.addListener(update => {
      if (update.type === 'chunk') {
        const bytes = decode(update.data)
        reply(message.id, { type: 'chunk', bytes: bytes.buffer }, [bytes.buffer])
        return
      }
      reply(message.id, update)
      if (update.type === 'done' || update.type === 'error') {
        ports.delete(message.id)
        port.disconnect()
      }
    })
    port.onDisconnect.addListener(() => {
      if (ports.delete(message.id)) reply(message.id, { type: 'error', code: 'disconnected', message: 'The download stopped.' })
    })
    port.postMessage({
      type: 'fetch', url: message.url, maxBytes: message.maxBytes, range: message.range,
      referrer: message.referrer, kind: message.kind
    })
    return undefined
  })
})()
