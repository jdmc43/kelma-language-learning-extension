import { kelmaLogin } from './lib/kelma-account.js'
import { DEFAULT_SERVER, isDefaultServer, normalizeServerUrl } from './lib/server-url.js'
import { KEYS, storeGet, storeRemove, storeSet } from './lib/store.js'
import { syncLogin, syncLogout, syncManifest, syncRegister } from './lib/sync-client.js'

const $ = (id) => document.getElementById(id)
const views = { signin: $('signin-view'), main: $('main-view'), settings: $('settings-view') }

function show(name) {
  for (const [key, el] of Object.entries(views)) el.hidden = key !== name
  $('settings-button').hidden = name === 'signin'
}

const serverKind = () => document.querySelector('input[name="server-kind"]:checked')?.value || 'kelma'

function selectedServer() {
  if (serverKind() === 'kelma') return DEFAULT_SERVER
  return normalizeServerUrl($('server-url').value)
}

// A custom server needs a host permission grant before we can fetch from it.
async function ensureHostAccess(server) {
  if (isDefaultServer(server)) return true
  const api = globalThis.browser ?? globalThis.chrome
  const origin = `${server}/*`
  if (await api.permissions.contains({ origins: [origin] })) return true
  try {
    return await api.permissions.request({ origins: [origin] })
  } catch {
    return false
  }
}

async function refresh() {
  const stored = await storeGet([KEYS.server, KEYS.syncToken, KEYS.syncUser, KEYS.kelmaUser, KEYS.openRouterKey])
  if (!stored[KEYS.syncToken]) {
    show('signin')
    return
  }
  const server = stored[KEYS.server] || DEFAULT_SERVER
  const kelmaUser = stored[KEYS.kelmaUser]
  $('main-summary').textContent = `Signed in as ${stored[KEYS.syncUser]} · ${isDefaultServer(server) ? 'Kelma' : server}`
  $('main-extras').textContent = kelmaUser
    ? `Kelma account ${kelmaUser}: the hosted library and assistant can join this panel in a later version.`
    : 'Kelma extras (hosted library, assistant) are unavailable on a third-party sync server for now.'
  $('settings-account').textContent = `${stored[KEYS.syncUser]} · ${server}`
  $('openrouter-key').value = stored[KEYS.openRouterKey] || ''
  show('main')

  try {
    const manifest = await syncManifest(server, stored[KEYS.syncToken])
    const decks = Array.isArray(manifest?.decks) ? manifest.decks.length : null
    $('main-extras').textContent += decks === null ? '' : ` ${decks} deck${decks === 1 ? '' : 's'} on the server.`
  } catch {
    $('main-extras').textContent += ' Could not reach the server right now.'
  }
}

function setBusy(busy) {
  $('signin-submit').disabled = busy
  $('signin-submit').textContent = busy ? 'Signing in…' : 'Sign in'
}

async function signIn(event) {
  event.preventDefault()
  const error = $('signin-error')
  error.hidden = true
  const server = selectedServer()
  if (!server) {
    error.textContent = 'That server address is not valid (https, or http on localhost).'
    error.hidden = false
    return
  }
  const user = $('signin-user').value.trim()
  const password = $('signin-password').value
  setBusy(true)
  try {
    if (!(await ensureHostAccess(server))) throw new Error('The extension needs permission to reach that server.')
    const auth = await syncLogin(server, user, password)

    // Kelma's own server: also sign in to kelma.tech, so the Kelma extras can
    // appear for this account later. A site hiccup must not break sync sign-in.
    let kelma = null
    if (isDefaultServer(server)) {
      kelma = await kelmaLogin(user, password).catch(() => null)
    }

    await storeSet({
      [KEYS.server]: server,
      [KEYS.syncToken]: auth.token,
      [KEYS.syncUser]: user,
      [KEYS.clientId]: auth.clientId,
      ...(kelma ? { [KEYS.kelmaToken]: kelma.token, [KEYS.kelmaUser]: kelma.email } : {})
    })
    $('signin-password').value = ''
    await refresh()
  } catch (err) {
    error.textContent = err?.message || 'Sign-in failed.'
    error.hidden = false
  } finally {
    setBusy(false)
  }
}

async function register() {
  const error = $('signin-error')
  error.hidden = true
  const server = selectedServer()
  const user = $('signin-user').value.trim()
  const password = $('signin-password').value
  if (!server || !user || !password) {
    error.textContent = 'Enter the server, a username and a password first.'
    error.hidden = false
    return
  }
  setBusy(true)
  try {
    if (!(await ensureHostAccess(server))) throw new Error('The extension needs permission to reach that server.')
    const auth = await syncRegister(server, user, password)
    await storeSet({
      [KEYS.server]: server,
      [KEYS.syncToken]: auth.token,
      [KEYS.syncUser]: user,
      [KEYS.clientId]: auth.clientId
    })
    $('signin-password').value = ''
    await refresh()
  } catch (err) {
    error.textContent = err?.message || 'Could not create the account.'
    error.hidden = false
  } finally {
    setBusy(false)
  }
}

async function signOut() {
  const stored = await storeGet([KEYS.server, KEYS.syncToken])
  if (stored[KEYS.syncToken]) await syncLogout(stored[KEYS.server] || DEFAULT_SERVER, stored[KEYS.syncToken])
  await storeRemove([KEYS.syncToken, KEYS.syncUser, KEYS.clientId, KEYS.kelmaToken, KEYS.kelmaUser])
  await refresh()
}

function wireUp() {
  document.querySelectorAll('input[name="server-kind"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      const custom = serverKind() === 'custom'
      $('server-url').hidden = !custom
      $('register-button').hidden = !custom
      $('user-label').firstChild.textContent = custom ? 'Username' : 'Email'
    })
  })
  $('signin-form').addEventListener('submit', signIn)
  $('register-button').addEventListener('click', register)
  $('signout-button').addEventListener('click', signOut)
  $('settings-button').addEventListener('click', () => show(views.settings.hidden ? 'settings' : 'main'))
  $('save-key').addEventListener('click', async () => {
    const key = $('openrouter-key').value.trim()
    if (key) await storeSet({ [KEYS.openRouterKey]: key })
    else await storeRemove([KEYS.openRouterKey])
    $('key-saved').hidden = false
    setTimeout(() => { $('key-saved').hidden = true }, 2000)
  })
}

wireUp()
void refresh()
