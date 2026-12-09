import { kelmaLogin } from './lib/kelma-account.js'
import { decryptKey, encryptKey } from './lib/key-vault.js'
import { DEFAULT_SERVER, isDefaultServer, normalizeServerUrl } from './lib/server-url.js'
import { KEYS, storeGet, storeRemove, storeSet } from './lib/store.js'
import { syncLogin, syncLogout, syncManifest, syncRegister } from './lib/sync-client.js'
import { wireStudyPanel } from './study-panel.js'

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
  const url = new URL(server)
  const origin = `${url.protocol}//${url.hostname}/*`
  try {
    // Request directly from the submit gesture, before any asynchronous lookup.
    return await api.permissions.request({ origins: [origin] })
  } catch {
    return false
  }
}

async function refresh() {
  const stored = await storeGet([KEYS.server, KEYS.syncToken, KEYS.syncUser, KEYS.kelmaUser])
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
  $('register-button').disabled = busy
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
      [KEYS.kelmaToken]: kelma?.token || null,
      [KEYS.kelmaUser]: kelma?.email || null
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
      [KEYS.clientId]: auth.clientId,
      [KEYS.kelmaToken]: null,
      [KEYS.kelmaUser]: null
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
  lockKey()
  const stored = await storeGet([KEYS.server, KEYS.syncToken])
  if (stored[KEYS.syncToken]) await syncLogout(stored[KEYS.server] || DEFAULT_SERVER, stored[KEYS.syncToken])
  await storeRemove([KEYS.syncToken, KEYS.syncUser, KEYS.clientId, KEYS.kelmaToken, KEYS.kelmaUser])
  await refresh()
}

const legacyKey = 'lle.openRouterKey'
let vault
let unlockedKey = null // Only in this panel's memory; closing it locks the vault.

function renderVault() {
  const unlocked = unlockedKey !== null
  $('vault-form').hidden = unlocked
  $('key-label').hidden = Boolean(vault)
  $('openrouter-key').required = !vault
  $('vault-password').autocomplete = vault ? 'current-password' : 'new-password'
  $('vault-submit').textContent = vault ? 'Unlock key' : 'Encrypt and save key'
  $('lock-key').hidden = !unlocked
  $('remove-key').hidden = !vault
  $('vault-status').textContent = unlocked ? 'Unlocked until you close this panel or lock it.' : vault ? 'Key saved and locked.' : 'No key saved. Use a password with at least 12 characters.'
}

function lockKey() {
  cancelStudyAi()
  unlockedKey = null
  $('vault-form').reset()
  $('vault-error').hidden = true
  renderVault()
}

async function changeVault(action) {
  const error = $('vault-error')
  error.hidden = true
  const controls = ['vault-submit', 'remove-key', 'signout-button'].map($)
  controls.forEach(control => { control.disabled = true })
  try {
    await action()
  } catch (err) {
    error.textContent = err.message || 'Could not update the key vault.'
    error.hidden = false
  } finally {
    $('vault-form').reset()
    controls.forEach(control => { control.disabled = false })
    renderVault()
  }
}

async function loadVault() {
  const stored = await storeGet([KEYS.openRouterVault, legacyKey])
  if (Object.hasOwn(stored, legacyKey)) {
    await storeRemove(legacyKey)
    $('vault-notice').hidden = false
  }
  vault = stored[KEYS.openRouterVault]
  renderVault()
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
  $('vault-form').addEventListener('submit', event => {
    event.preventDefault()
    if ($('vault-submit').disabled) return
    void changeVault(async () => {
      const password = $('vault-password').value
      if (vault) {
        unlockedKey = await decryptKey(vault, password)
      } else {
        const encrypted = await encryptKey($('openrouter-key').value.trim(), password)
        await storeSet({ [KEYS.openRouterVault]: encrypted })
        vault = encrypted
      }
    })
  })
  $('lock-key').addEventListener('click', lockKey)
  $('remove-key').addEventListener('click', () => {
    if (!window.confirm('Remove the OpenRouter key from this extension?')) return
    void changeVault(async () => {
      await storeRemove(KEYS.openRouterVault)
      vault = undefined
      lockKey()
    })
  })
}

wireUp()
void loadVault().catch(() => {
  $('vault-form').hidden = true
  $('vault-status').textContent = 'Could not load the vault. Reopen the panel to retry.'
})
const cancelStudyAi = wireStudyPanel({ getOpenRouterKey: () => unlockedKey })
void refresh()
