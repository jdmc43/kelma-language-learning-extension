// The panel's link to reading mode on a tab (page-words.js): the page sends its
// words and taps, the panel answers with the words' states.
const api = globalThis.browser ?? globalThis.chrome
const PORT = 'kelma-page-words'

export function createPageReader({ onWord, onWords, onActivity, onStop }) {
  let port
  let tabId

  function stop() {
    const current = port
    port = undefined
    tabId = undefined
    current?.disconnect()
  }

  async function start(tab, { lang = '', states = {} } = {}) {
    stop()
    // Kelma's own PDF view has reading mode built in; other pages get it injected.
    const viewer = String(tab.url || '').startsWith(api.runtime.getURL('pdf.html'))
    if (!viewer) await api.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, files: ['page-words.js'] })
    const current = viewer ? api.runtime.connect({ name: `${PORT}@${tab.id}` }) : api.tabs.connect(tab.id, { name: PORT, frameId: 0 })
    port = current
    tabId = tab.id
    current.onMessage.addListener(message => {
      if (port !== current) return
      if (message?.type === 'word' && typeof message.text === 'string') onWord({ text: message.text, context: String(message.context || '') })
      else if (message?.type === 'words' && Array.isArray(message.keys)) onWords(message.keys.map(String))
      else if (message?.type === 'activity') onActivity()
    })
    current.onDisconnect.addListener(() => {
      if (port !== current) return
      port = undefined
      tabId = undefined
      onStop()
    })
    current.postMessage({ type: 'start', lang, states })
  }

  return {
    start,
    stop,
    /** The states of words (key -> state; 'newlemma' for a new lemma), and keys that have none now. */
    states: (states, cleared = []) => { try { port?.postMessage({ type: 'states', states, cleared }) } catch {} },
    get on() { return Boolean(port) },
    get tabId() { return tabId }
  }
}
