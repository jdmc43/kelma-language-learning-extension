// Asks the learner to let the extension download from one site (or all) for
// Kelma's website. permissions.request must run from a click in an extension page.
const api = globalThis.browser ?? globalThis.chrome
const params = new URLSearchParams(location.search)
const id = params.get('id') || ''
const origin = params.get('origin') || ''
const pattern = params.get('pattern') || ''
const host = (() => { try { return new URL(origin).hostname } catch { return 'this site' } })()

document.getElementById('host').textContent = host
document.getElementById('host-button').textContent = host
document.getElementById('origin').textContent = origin

async function finish(granted) {
  await api.runtime.sendMessage({ type: 'lle-approval', id, granted }).catch(() => {})
  // A popup window closes itself; on Firefox for Android this page is a tab.
  const tab = await api.tabs?.getCurrent?.().catch(() => null)
  if (tab?.id !== undefined) await api.tabs.remove(tab.id).catch(() => window.close())
  else window.close()
}

async function ask(origins) {
  const status = document.getElementById('status')
  try {
    if (await api.permissions.request({ origins })) return finish(true)
    status.textContent = 'Access wasn’t given.'
  } catch (error) {
    status.textContent = String(error?.message || error)
  }
  return undefined
}

// The window opens over Kelma while the learner may still be clicking or typing
// there: the buttons wait a moment so a stray click or Enter can't approve a site.
const buttons = [...document.querySelectorAll('button')]
for (const button of buttons) button.disabled = true
setTimeout(() => { for (const button of buttons) button.disabled = false }, 600)

document.getElementById('allow-site').addEventListener('click', () => ask([pattern]))
document.getElementById('allow-all').addEventListener('click', () => ask(['http://*/*', 'https://*/*']))
document.getElementById('deny').addEventListener('click', () => finish(false))
