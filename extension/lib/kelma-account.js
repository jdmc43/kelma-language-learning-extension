// Kelma-account sign-in (kelma.tech). Only used when the user picks Kelma's own
// sync server; it unlocks the Kelma extras (hosted library, the assistant, Kelma
// dictionaries) that a third-party KelmaSync server doesn't have. Third-party
// sign-ins never touch this.
const KELMA_LOGIN = 'https://kelma.tech/async/anon/log_in'

// -> { token, email }. Throws with the site's own message on a bad login.
export async function kelmaLogin(email, password) {
  const response = await fetch(KELMA_LOGIN, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: String(email || '').trim().toLowerCase(), password })
  })
  let payload = null
  try {
    payload = await response.json()
  } catch { /* non-JSON */ }
  if (!response.ok || !payload?.token) {
    throw new Error(payload?.message || payload?.error || 'Could not sign in to Kelma.')
  }
  return { token: String(payload.token), email: String(email || '').trim().toLowerCase() }
}
