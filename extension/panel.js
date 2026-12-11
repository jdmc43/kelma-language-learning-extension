import { kelmaLogin } from './lib/kelma-account.js'
import { decryptKey, encryptKey } from './lib/key-vault.js'
import { confirmAction } from './lib/panel-dialog.js'
import { DEFAULT_SERVER, isDefaultServer, normalizeServerUrl } from './lib/server-url.js'
import { KEYS, storeGet, storeRemove, storeSet } from './lib/store.js'
import { syncLogin, syncLogout, syncRegister } from './lib/sync-client.js'
import { wireStudyPanel } from './study/study.js'

const $ = (id) => document.getElementById(id)
const views = { signin: $('signin-view'), main: $('main-view'), settings: $('settings-view') }

function show(name) {
  for (const [key, el] of Object.entries(views)) el.hidden = key !== name
  const settings = $('settings-button')
  settings.hidden = name === 'signin'
  settings.textContent = name === 'settings' ? 'Back to study' : 'Settings'
}

function updateServerFields() {
  const custom = $('server-kind').value === 'custom'
  $('server-url-label').hidden = !custom
  $('register-button').hidden = !custom
  $('kelma-signup').hidden = custom
  $('user-label').textContent = custom ? 'Username' : 'Email'
  $('signin-user').inputMode = custom ? 'text' : 'email'
  $('signin-error').hidden = true
}

function selectedServer() {
  if ($('server-kind').value === 'kelma') return DEFAULT_SERVER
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
  const stored = await storeGet([KEYS.server, KEYS.syncToken, KEYS.syncUser, KEYS.kelmaToken])
  if (!stored[KEYS.syncToken]) {
    show('signin')
    return
  }
  const server = stored[KEYS.server] || DEFAULT_SERVER
  const hosted = isDefaultServer(server)
  const user = stored[KEYS.syncUser]
  $('main-extras').hidden = !hosted || Boolean(stored[KEYS.kelmaToken])
  $('main-extras').textContent = 'Sync is connected. Sign out and back in to reconnect your Kelma library and AI.'
  $('settings-account').textContent = `${user} · ${hosted ? 'Kelma' : server}`
  show('main')
}

async function authenticate({ create = false } = {}) {
  const form = $('signin-form')
  const error = $('signin-error')
  error.hidden = true
  if (!form.reportValidity() || $('signin-submit').disabled) return
  const server = selectedServer()
  const user = $('signin-user').value.trim()
  const password = $('signin-password').value
  if (!server || !user || (create && isDefaultServer(server))) {
    error.textContent = !server ? 'Enter an HTTPS server address, or HTTP for localhost.'
      : !user ? 'Enter your username or email.' : 'Create a Kelma account on kelma.tech.'
    error.hidden = false
    return
  }
  const controls = Array.from(form.elements).filter(element => !element.disabled)
  controls.forEach(control => { control.disabled = true })
  const button = $(create ? 'register-button' : 'signin-submit')
  const label = button.textContent
  button.textContent = create ? 'Creating account…' : 'Signing in…'
  try {
    if (!(await ensureHostAccess(server))) throw new Error('Allow access to your sync server to continue.')
    const auth = await (create ? syncRegister : syncLogin)(server, user, password)
    const kelma = isDefaultServer(server) ? await kelmaLogin(user, password).catch(() => null) : null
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
    error.textContent = err.message || (create ? 'Could not create the account.' : 'Could not sign in.')
    error.hidden = false
  } finally {
    controls.forEach(control => { control.disabled = false })
    button.textContent = label
  }
}

async function signOut() {
  const button = $('signout-button')
  const error = $('signout-error')
  button.disabled = true
  button.textContent = 'Signing out…'
  error.hidden = true
  try {
    lockKey()
    const stored = await storeGet([KEYS.server, KEYS.syncToken])
    if (stored[KEYS.syncToken]) await syncLogout(stored[KEYS.server] || DEFAULT_SERVER, stored[KEYS.syncToken])
    await storeRemove([KEYS.syncToken, KEYS.syncUser, KEYS.clientId, KEYS.kelmaToken, KEYS.kelmaUser])
    await refresh()
  } catch {
    error.textContent = 'Could not sign out. Try again.'
    error.hidden = false
  } finally {
    button.disabled = false
    button.textContent = 'Sign out'
  }
}

const legacyKey = 'lle.openRouterKey'
const TEXT_MODEL = 'lle.openRouterTextModel'
let vault
let unlockedKey = null // Only in this panel's memory; closing it locks the vault.

function renderVault() {
  const unlocked = unlockedKey !== null
  $('vault-form').hidden = unlocked
  $('key-label').hidden = Boolean(vault)
  $('openrouter-key').required = !vault
  $('vault-password').autocomplete = vault ? 'current-password' : 'new-password'
  $('vault-submit').textContent = vault ? 'Unlock key' : 'Save encrypted key'
  $('vault-password-help').hidden = Boolean(vault)
  $('lock-key').hidden = !unlocked
  $('remove-key').hidden = !vault
  $('vault-status').textContent = unlocked ? 'Unlocked until you close this panel or lock the key.' : vault ? 'Key locked. Enter your vault password to use it.' : 'No key saved.'
  study.updateAiControls()
}

function lockKey() {
  study.cancelAi()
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
  $('server-kind').addEventListener('change', updateServerFields)
  $('signin-form').addEventListener('submit', event => { event.preventDefault(); void authenticate() })
  $('register-button').addEventListener('click', () => void authenticate({ create: true }))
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
  $('openrouter-text-model').addEventListener('change', () => {
    const model = $('openrouter-text-model').value.trim()
    void (model ? storeSet({ [TEXT_MODEL]: model }) : storeRemove(TEXT_MODEL))
  })
  $('remove-key').addEventListener('click', async () => {
    if (!await confirmAction({ title: 'Remove OpenRouter key?', detail: 'This only removes the copy stored in this browser. It does not revoke the key in OpenRouter.', action: 'Remove key', danger: true })) return
    void changeVault(async () => {
      await storeRemove(KEYS.openRouterVault)
      vault = undefined
      lockKey()
    })
  })
}

const study = wireStudyPanel({
  getOpenRouterKey: () => unlockedKey,
  openKeySettings: () => {
    show('settings')
    const input = vault ? $('vault-password') : $('openrouter-key')
    input.focus()
  }
})
wireUp()
void storeGet(TEXT_MODEL).then(stored => { $('openrouter-text-model').value = stored[TEXT_MODEL] || '' }, () => {})
void loadVault().catch(() => {
  $('vault-form').hidden = true
  $('vault-status').textContent = 'Could not load the vault. Reopen the panel to retry.'
})
void refresh()
