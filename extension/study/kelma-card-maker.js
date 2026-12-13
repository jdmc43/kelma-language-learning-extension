// Kelma accounts: kelma.tech's own Card Maker in the Cards tab
// (/card-maker?embed=1), the one Study and the Media Helper showed — Kelma writes
// the card, the learner reviews and edits it there (flip, redo, reject, accept,
// another picture, the word's audio) and the queues are kelma.tech's. Make card in
// the word panel goes to it ({ type: 'make-card', card }), the scene following
// when it's taken; it says when words got cards. Until kelma.tech has the page
// (or it can't sign in), the panel keeps its own Card Maker (kelma-cards.js).
const KELMA = 'https://kelma.tech'
const $ = id => document.getElementById(id)

export function createKelmaCardMaker({ onReady, onAddedWords }) {
  const frame = $('card-maker-frame')
  let ready = false
  let settings = null
  const queued = [] // what was asked before the page was ready

  const post = message => frame.contentWindow?.postMessage({ source: 'kelma-panel', ...message }, KELMA)

  addEventListener('message', event => {
    if (!frame.contentWindow || event.source !== frame.contentWindow || event.origin !== KELMA || event.data?.source !== 'kelma-embed') return
    const message = event.data
    if (message.type === 'card-maker-ready') {
      ready = message.signedIn === true
      if (ready) {
        if (settings) post({ type: 'card-maker-settings', ...settings })
        while (queued.length) post(queued.shift())
      }
      frame.hidden = !ready
      onReady(ready)
    } else if (message.type === 'card-maker-size' && Number.isFinite(message.height)) {
      frame.style.height = `${Math.max(320, Math.min(4000, message.height))}px`
    } else if (message.type === 'card-maker-added-words' && message.payload) {
      onAddedWords(message.payload)
    }
  })

  const send = message => { if (ready) post(message); else queued.push(message) }

  return {
    get ready() { return ready },
    /** A Kelma account: the page loads (once). */
    load() {
      if (!frame.getAttribute('src')) frame.src = `${KELMA}/card-maker?embed=1`
    },
    /** Signed out or another account: it starts again when asked. */
    reset() {
      ready = false
      queued.length = 0
      frame.hidden = true
      frame.removeAttribute('src')
    },
    /** The deck and languages studied (and the video's dialect). */
    settings(next) {
      settings = next
      if (ready) post({ type: 'card-maker-settings', ...settings })
    },
    /**
     * Make card: card is { text, suggestedTranslation, pronunciationContext,
     * grammarExplanation, dialectWord, dialectFor, dialectMode, fromDialect };
     * scene a promise of the line's scene payload (or null).
     */
    make(card, scene = null) {
      const sceneId = scene ? crypto.randomUUID() : ''
      send({ type: 'make-card', card: { ...card, ...(sceneId ? { sceneId } : {}) } })
      if (scene) void Promise.resolve(scene).then(value => value, () => null).then(value => send({ type: 'card-maker-scene', id: sceneId, scene: value || null }))
    }
  }
}
