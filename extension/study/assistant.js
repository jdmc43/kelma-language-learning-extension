// The Kelma assistant beside the page (Kelma accounts), as in Kelma Media
// Helper: kelma.tech's assistant in a frame (it takes the learner's session
// from the extension). It may ask what the learner is studying, say it changed
// subtitles, and ask for a screenshot of the tab, which the learner allows
// here, outside Kelma's frame, each time.
const api = globalThis.browser ?? globalThis.chrome
const KELMA = 'https://kelma.tech'
const $ = id => document.getElementById(id)

export function createAssistant({ studyPage, activeTab, onSubtitlesChanged }) {
  const frame = $('assistant-frame')
  let shots = Promise.resolve()

  // The frame fills the panel below the tabs.
  function fit() {
    if (frame.closest('[hidden]')) return
    const top = frame.getBoundingClientRect().top + scrollY
    frame.style.height = `${Math.max(360, Math.floor(innerHeight - top))}px`
  }
  addEventListener('resize', fit)

  function open(draft = '') {
    if (!frame.getAttribute('src')) {
      frame.src = `${KELMA}/assistant?embed=1${draft ? `&draft=${encodeURIComponent(draft)}` : ''}`
    } else if (draft) {
      frame.contentWindow?.postMessage({ source: 'kelma-panel', type: 'draft', text: draft }, KELMA)
    }
    requestAnimationFrame(fit)
  }

  // Resolves true when the learner allows (and grants access to the site when
  // Kelma lacks it: Firefox asks for permissions only straight from a click).
  function askToCapture(reason, host, origins) {
    return new Promise(resolve => {
      $('shot-title').textContent = host ? `The assistant wants a screenshot of ${host}` : 'The assistant wants a screenshot of this tab'
      $('shot-reason').textContent = reason ? `“${reason}”` : ''
      $('shot-reason').hidden = !reason
      $('shot-consent').hidden = false
      $('shot-allow').focus()
      const done = granted => {
        $('shot-consent').hidden = true
        $('shot-allow').onclick = null
        $('shot-deny').onclick = null
        requestAnimationFrame(fit)
        resolve(granted)
      }
      $('shot-allow').onclick = () => {
        if (!origins) return done(true)
        api.permissions.request({ origins }).then(done, () => done(false))
      }
      $('shot-deny').onclick = () => done(false)
      requestAnimationFrame(fit)
    })
  }

  async function screenshotFor(message, reply) {
    const target = await activeTab().catch(() => null)
    let url = null
    try { url = new URL(target?.url || '') } catch { url = null }
    if (!target?.id || !url || !/^https?:$/.test(url.protocol)) return reply({ type: 'screenshot-result', error: 'There’s no page to take a screenshot of.' })
    const host = url.hostname.replace(/^www\./, '')
    const origins = [`${url.protocol}//${url.hostname}/*`]
    const needsAccess = !(await api.permissions.contains({ origins }).catch(() => true))
    if (!message.userInitiated || needsAccess) {
      const granted = await askToCapture(String(message.reason || '').slice(0, 200), host, needsAccess ? origins : null)
      if (!granted) return reply({ type: 'screenshot-result', error: needsAccess ? `The learner didn’t let Kelma see ${host}.` : 'The learner chose not to share a screenshot.' })
    }
    try {
      const dataUrl = await api.tabs.captureVisibleTab(target.windowId, { format: 'jpeg', quality: 85 })
      return reply({ type: 'screenshot-result', dataUrl, page: { url: target.url, title: target.title || '' } })
    } catch (error) {
      return reply({ type: 'screenshot-result', error: `The screenshot didn’t work: ${String(error?.message || error).slice(0, 160)}` })
    }
  }

  addEventListener('message', async event => {
    if (!frame.contentWindow || event.source !== frame.contentWindow || event.origin !== KELMA || event.data?.source !== 'kelma-embed') return
    const message = event.data
    const reply = data => frame.contentWindow?.postMessage({ source: 'kelma-panel', id: message.id, ...data }, KELMA)
    // What the learner is studying beside the assistant: the page, the key its
    // subtitles are kept under, and the video's time.
    if (message.type === 'study-page-request' && typeof message.id === 'string') {
      reply({ type: 'study-page', page: await studyPage().catch(() => null) })
    } else if (message.type === 'subtitles-changed' && Array.isArray(message.sourceKeys)) {
      // The assistant fixed (or restored) subtitles: the new ones show at once.
      onSubtitlesChanged(message.sourceKeys.map(String).slice(0, 50))
    } else if (message.type === 'screenshot-request' && typeof message.id === 'string') {
      reply({ type: 'screenshot-asking' })
      shots = shots.then(() => screenshotFor(message, reply)).catch(() => {})
    }
  })

  return {
    open,
    fit,
    /** Another account: the frame starts again (and takes the new session). */
    reset() {
      frame.removeAttribute('src')
      $('shot-consent').hidden = true
    }
  }
}
