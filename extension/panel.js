import { CONNECT_DEFAULT_URL, createConnect, normalizeConnectUrl } from './lib/anki-connect.js'
import { kelmaLogin } from './lib/kelma-account.js'
import { decryptKey, encryptKey } from './lib/key-vault.js'
import { confirmAction } from './lib/panel-dialog.js'
import { DEFAULT_SERVER, isDefaultServer, normalizeServerUrl } from './lib/server-url.js'
import { KEYS, storeGet, storeRemove, storeSet } from './lib/store.js'
import { syncLogin, syncLogout, syncRegister } from './lib/sync-client.js'
import { CONNECT_KEY, CONNECT_ONLY, askConnectAccess, connectConfig } from './study/connect-cards.js'
import { wireStudyPanel } from './study/study.js'

const api = globalThis.browser ?? globalThis.chrome
const $ = id => document.getElementById(id)
const TEXT_MODEL = 'lle.openRouterTextModel'
const LEGACY_KEY = 'lle.openRouterKey'

// ---- Views ------------------------------------------------------------------
function show(name) {
  $('signin-view').hidden = name !== 'signin'
  $('main-view').hidden = name !== 'main'
  $('settings-view').hidden = name !== 'settings'
  $('appbar').hidden = name === 'signin'
  $('study-chip').hidden = name === 'settings'
  $('settings-button').hidden = name === 'settings'
  if (name === 'settings') showSettingsPage('home')
  scrollTo(0, 0)
}

// Settings: the home page (the account, your cards, a row for each of the rest)
// and a page for each row.
const SETTINGS_PAGES = ['home', 'cards', 'connection', 'language', 'words', 'lookup', 'key']
let settingsPage = 'home'
function showSettingsPage(page) {
  settingsPage = SETTINGS_PAGES.includes(page) ? page : 'home'
  for (const name of SETTINGS_PAGES) $(`settings-${name}`).hidden = name !== settingsPage
  $('settings-back-label').textContent = settingsPage === 'home' ? 'Back to studying' : 'Settings'
  if (settingsPage !== 'key' && !vault) { addingKey = false; renderVault() }
  study?.renderSettings()
  scrollTo(0, 0)
}

async function refresh() {
  const stored = await storeGet([KEYS.server, KEYS.syncToken, KEYS.syncUser, KEYS.kelmaToken, CONNECT_ONLY, CONNECT_KEY])
  // Without an account: Kelma Review or Anki on this computer, through KelmaConnect or AnkiConnect.
  $('signin-back').hidden = true
  if (!stored[KEYS.syncToken] && stored[CONNECT_ONLY] === true) {
    $('main-extras').hidden = true
    $('settings-account').textContent = 'Kelma Review or Anki on this computer'
    $('settings-server').textContent = `Through KelmaConnect or AnkiConnect · ${new URL(connectConfig(stored[CONNECT_KEY]).url).host} · no account`
    $('signout-button').textContent = 'Disconnect'
    syncStatus('none', 'Not signed in', 'Sign in with a Kelma account, or to your own KelmaSync server, to add cards through KelmaSync too. Cards keep going to Kelma Review or Anki until you choose otherwise.', true)
    show('main')
    return
  }
  $('signout-button').textContent = 'Sign out'
  if (!stored[KEYS.syncToken]) { show('signin'); return }
  const server = stored[KEYS.server] || DEFAULT_SERVER
  const hosted = isDefaultServer(server)
  $('main-extras').hidden = !hosted || Boolean(stored[KEYS.kelmaToken])
  $('main-extras').textContent = 'Your cards sync, but Kelma’s word list and AI aren’t connected. Sign out and back in to connect them.'
  $('settings-account').textContent = stored[KEYS.syncUser]
  $('settings-server').textContent = hosted ? 'Kelma account · syncs with Kelma Review' : `Your KelmaSync server · ${new URL(server).host}`
  if (hosted && stored[KEYS.kelmaToken]) syncStatus('unlocked', `Kelma account · ${stored[KEYS.syncUser]}`, 'Kelma writes your cards and adds them to KelmaSync; Kelma Review and kelma.tech sync them.')
  else if (hosted) syncStatus('locked', `KelmaSync · ${stored[KEYS.syncUser]}`, 'Kelma’s word list and AI aren’t connected: sign out and back in to connect them.')
  else syncStatus('unlocked', `Your KelmaSync server · ${new URL(server).host}`, `Signed in as ${stored[KEYS.syncUser]}. Kelma Review syncs with it.`)
  show('main')
}

// Settings → Card connection: KelmaSync's state (and signing in to it without an account yet).
function syncStatus(state, text, note, canSignIn = false) {
  $('sync-status').dataset.state = state
  $('sync-status').querySelector('span').textContent = text
  $('sync-note').textContent = note
  $('sync-signin').hidden = !canSignIn
}

// ---- Signing in ---------------------------------------------------------------
let customServer = false

function setCustomServer(on) {
  customServer = on
  $('server-url-label').hidden = !on
  $('register-button').hidden = !on
  $('kelma-signup').hidden = on
  $('signin-title').textContent = on ? 'Sign in to your KelmaSync server' : 'Sign in with your Kelma account'
  $('user-label').textContent = on ? 'Username' : 'Email'
  $('signin-user').inputMode = on ? 'text' : 'email'
  $('server-switch').textContent = on ? 'Use a Kelma account instead' : 'Use your own KelmaSync server'
  $('signin-error').hidden = true
  ;(on ? $('server-url') : $('signin-user')).focus()
}

const selectedServer = () => (customServer ? normalizeServerUrl($('server-url').value) : DEFAULT_SERVER)

// A custom server needs the site's permission, asked straight from the click.
async function ensureHostAccess(server) {
  if (isDefaultServer(server)) return true
  const { protocol, hostname } = new URL(server)
  const origins = [`${protocol}//${hostname}/*`]
  try {
    // (Already allowed: no need to ask again.)
    return (await api.permissions.contains({ origins })) || await api.permissions.request({ origins })
  } catch {
    return false
  }
}

async function authenticate({ create = false } = {}) {
  const error = $('signin-error')
  error.hidden = true
  const server = selectedServer()
  const user = $('signin-user').value.trim()
  const password = $('signin-password').value
  const problem = !server ? 'Enter your server’s address (HTTPS, or HTTP on localhost).'
    : !user ? (customServer ? 'Enter your username.' : 'Enter your email.')
      : !password ? 'Enter your password.' : ''
  if (problem) {
    error.textContent = problem
    error.hidden = false
    return
  }
  const form = $('signin-form')
  const controls = Array.from(form.elements).filter(element => !element.disabled)
  controls.forEach(control => { control.disabled = true })
  const button = $(create ? 'register-button' : 'signin-submit')
  const label = button.textContent
  button.textContent = create ? 'Creating your account…' : 'Signing in…'
  try {
    if (!(await ensureHostAccess(server))) throw new Error('Kelma needs permission to reach your server.')
    const auth = await (create ? syncRegister : syncLogin)(server, user, password)
    const kelma = isDefaultServer(server) ? await kelmaLogin(user, password).catch(() => null) : null
    // Signing in from Kelma Review or Anki alone: cards keep going there (until changed in Card connection).
    const before = await storeGet([CONNECT_ONLY, CONNECT_KEY])
    if (before[CONNECT_ONLY] === true) await storeSet({ [CONNECT_KEY]: { ...connectConfig(before[CONNECT_KEY]), on: true } })
    await storeSet({
      [KEYS.server]: server,
      [KEYS.syncToken]: auth.token,
      [KEYS.syncUser]: user,
      [KEYS.clientId]: auth.clientId,
      [KEYS.kelmaToken]: kelma?.token || null,
      [KEYS.kelmaUser]: kelma?.email || null,
      [CONNECT_ONLY]: false
    })
    $('signin-password').value = ''
    await refresh()
  } catch (err) {
    error.textContent = err.message || (create ? 'The account couldn’t be created.' : 'Couldn’t sign in.')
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
  error.hidden = true
  try {
    lockKey()
    const stored = await storeGet([KEYS.server, KEYS.syncToken])
    if (stored[KEYS.syncToken]) await syncLogout(stored[KEYS.server] || DEFAULT_SERVER, stored[KEYS.syncToken])
    await storeRemove([KEYS.syncToken, KEYS.syncUser, KEYS.clientId, KEYS.kelmaToken, KEYS.kelmaUser, CONNECT_ONLY])
    await refresh()
  } catch {
    error.textContent = 'Couldn’t sign out. Try again.'
    error.hidden = false
  } finally {
    button.disabled = false
  }
}

// ---- Kelma Review or Anki on this computer, without an account ----------
function showConnectSignin(on) {
  $('signin-form').hidden = on
  $('connect-signin').hidden = !on
  $('server-switch').hidden = on
  $('connect-switch').textContent = on ? 'Sign in with an account instead' : 'Use Kelma Review or Anki on this computer, without an account'
  if (on) { $('connect-signin-url').value ||= '127.0.0.1:8765'; $('connect-signin-submit').focus() }
}
async function connectWithoutAccount() {
  const error = $('connect-signin-error')
  const note = $('connect-signin-status')
  error.hidden = true
  const url = normalizeConnectUrl($('connect-signin-url').value) || CONNECT_DEFAULT_URL
  const button = $('connect-signin-submit')
  button.disabled = true
  try {
    if (!(await askConnectAccess(url))) throw new Error('Kelma needs your permission to reach Kelma Review or Anki on this computer.')
    note.textContent = 'Connecting… if Kelma Review or Anki asks whether to let this extension in, choose Allow.'
    const connect = createConnect({ url })
    await connect.requestPermission()
    await connect.deckNames()
    const stored = await storeGet(CONNECT_KEY)
    await storeSet({ [CONNECT_KEY]: { ...connectConfig(stored[CONNECT_KEY]), url, on: true }, [CONNECT_ONLY]: true })
    note.textContent = ''
    await refresh()
  } catch (err) {
    note.textContent = ''
    error.textContent = err.message || 'Couldn’t connect to Kelma Review or Anki.'
    error.hidden = false
  } finally {
    button.disabled = false
  }
}

// ---- The OpenRouter key -------------------------------------------------------
let vault
let unlockedKey = null // Only in this panel's memory; closing it locks the key.
let addingKey = false // No key yet: the form shows after "Add a key".

function renderVault() {
  const unlocked = unlockedKey !== null
  $('vault-form').hidden = unlocked || (!vault && !addingKey)
  $('vault-add').hidden = Boolean(vault) || addingKey
  $('vault-model').hidden = !vault
  $('key-label').hidden = Boolean(vault)
  $('openrouter-key').required = !vault
  $('vault-password').autocomplete = vault ? 'current-password' : 'new-password'
  $('vault-submit').textContent = vault ? 'Unlock' : 'Save key'
  $('vault-password-help').hidden = Boolean(vault)
  $('lock-key').hidden = !unlocked
  $('remove-key').hidden = !vault
  $('vault-status').dataset.state = unlocked ? 'unlocked' : vault ? 'locked' : 'none'
  $('vault-status').querySelector('span').textContent = unlocked ? 'Unlocked until you close this panel.'
    : vault ? 'Saved and locked. Unlock it to use it.' : 'No key yet.'
  const model = $('openrouter-text-model').value.trim()
  $('key-summary').textContent = unlocked ? `Unlocked${model ? ` · ${model}` : ' · add a model'}` : vault ? 'Saved, locked' : 'Not added · optional'
  study?.updateAiControls()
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
    error.textContent = err.message || 'The key couldn’t be changed.'
    error.hidden = false
  } finally {
    $('vault-form').reset()
    controls.forEach(control => { control.disabled = false })
    renderVault()
  }
}

async function loadVault() {
  const stored = await storeGet([KEYS.openRouterVault, LEGACY_KEY])
  if (Object.hasOwn(stored, LEGACY_KEY)) {
    await storeRemove(LEGACY_KEY)
    $('vault-notice').hidden = false
  }
  vault = stored[KEYS.openRouterVault]
  renderVault()
}

// ---- Wiring ----------------------------------------------------------------------
const study = wireStudyPanel({
  getOpenRouterKey: () => unlockedKey,
  hasOpenRouterKey: () => Boolean(vault),
  openKeySettings: () => {
    show('settings')
    showSettingsPage('key')
    addingKey = !vault
    renderVault()
    ;(vault ? $('vault-password') : $('openrouter-key')).focus()
  }
})

$('server-switch').addEventListener('click', () => setCustomServer(!customServer))
$('connect-switch').addEventListener('click', () => showConnectSignin($('connect-signin').hidden))
$('connect-signin').addEventListener('submit', event => { event.preventDefault(); void connectWithoutAccount() })
$('signin-form').addEventListener('submit', event => { event.preventDefault(); void authenticate() })
$('register-button').addEventListener('click', () => void authenticate({ create: true }))
$('signout-button').addEventListener('click', signOut)
$('settings-button').addEventListener('click', () => show('settings'))
$('settings-back').addEventListener('click', () => (settingsPage === 'home' ? show('main') : showSettingsPage('home')))
// Rows (and Your cards) open their page.
$('settings-view').addEventListener('click', event => {
  const row = event.target.closest('[data-page]')
  if (row) showSettingsPage(row.dataset.page)
})
$('vault-add').addEventListener('click', () => { addingKey = true; renderVault(); $('openrouter-key').focus() })
// Settings → Card connection → KelmaSync → Sign in (no account yet): the sign-in screen, with a way back.
$('sync-signin').addEventListener('click', () => {
  show('signin')
  $('signin-back').hidden = false
})
$('signin-back').addEventListener('click', () => void refresh())
$('vault-form').addEventListener('submit', event => {
  event.preventDefault()
  if ($('vault-submit').disabled) return
  void changeVault(async () => {
    const password = $('vault-password').value
    if (vault) {
      unlockedKey = await decryptKey(vault, password)
    } else {
      const key = $('openrouter-key').value.trim()
      const encrypted = await encryptKey(key, password)
      await storeSet({ [KEYS.openRouterVault]: encrypted })
      vault = encrypted
      // Just typed with its password: unlocked until the panel closes.
      unlockedKey = key
      addingKey = false
    }
  })
})
$('lock-key').addEventListener('click', lockKey)
$('remove-key').addEventListener('click', async () => {
  if (!await confirmAction({ title: 'Remove your OpenRouter key?', detail: 'This removes the copy in this browser. The key itself keeps working in OpenRouter.', action: 'Remove', danger: true })) return
  void changeVault(async () => {
    await storeRemove(KEYS.openRouterVault)
    vault = undefined
    lockKey()
  })
})
$('openrouter-text-model').addEventListener('change', () => {
  const model = $('openrouter-text-model').value.trim()
  void (model ? storeSet({ [TEXT_MODEL]: model }) : storeRemove(TEXT_MODEL))
  renderVault()
})

void storeGet(TEXT_MODEL).then(stored => { $('openrouter-text-model').value = stored[TEXT_MODEL] || ''; renderVault() }, () => {})
void loadVault().catch(() => {
  $('vault-form').hidden = true
  $('vault-status').querySelector('span').textContent = 'The key couldn’t be loaded. Reopen the panel to try again.'
})
void refresh()
