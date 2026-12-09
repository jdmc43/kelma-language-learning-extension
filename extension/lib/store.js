// chrome.storage.local, promised. Session state and the OpenRouter key never
// leave the device except to their own services (the chosen KelmaSync server,
// api.openrouter.ai). See README for what that storage does and doesn't encrypt.
const api = globalThis.browser ?? globalThis.chrome

export async function storeGet(keys) {
  return api.storage.local.get(keys)
}

export async function storeSet(entries) {
  return api.storage.local.set(entries)
}

export async function storeRemove(keys) {
  return api.storage.local.remove(keys)
}

// Everything the extension keeps. `kelmaToken` exists only after signing in to
// Kelma's own server (it unlocks the Kelma extras); the sync token works alone.
export const KEYS = {
  server: 'lle.server',
  syncToken: 'lle.syncToken',
  syncUser: 'lle.syncUser',
  clientId: 'lle.clientId',
  kelmaToken: 'lle.kelmaToken',
  kelmaUser: 'lle.kelmaUser',
  openRouterKey: 'lle.openRouterKey'
}
