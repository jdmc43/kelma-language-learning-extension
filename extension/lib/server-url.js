// Which KelmaSync server a sign-in goes to: Kelma's, or one entered by the user.
// Pure and dependency-free so the same rules are tested in Node (tests/).

export const DEFAULT_SERVER = 'https://sync2.kelma.tech'

// "sync.example.org/path" -> "https://sync.example.org"; trims, lowercases the
// host, requires https except for localhost. Returns null when invalid.
export function normalizeServerUrl(input) {
  let value = String(input || '').trim()
  if (!value) return null
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `https://${value}`
  let url
  try {
    url = new URL(value)
  } catch {
    return null
  }
  const host = url.hostname.toLowerCase()
  const local = host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local')
  if (url.protocol === 'http:' && !local) return null
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (!host || url.username || url.password) return null
  return `${url.protocol}//${url.host}`.replace(/\/+$/, '')
}

export function isDefaultServer(endpoint) {
  return normalizeServerUrl(endpoint) === DEFAULT_SERVER
}

// The kelma.tech site that matches the default KelmaSync server, for the
// Kelma-account extras (the hosted library, the assistant) this sign-in unlocks.
export function kelmaSiteOrigin(server) {
  return isDefaultServer(server) ? 'https://kelma.tech' : null
}
