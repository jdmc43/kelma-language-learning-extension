// KelmaSync v2 client: auth and the sync manifest. The one remote the extension
// needs for cards and word state. See API.md in jdmc43/kelma_sync_2.

async function request(server, path, { method = 'GET', token = '', body = null } = {}) {
  const response = await fetch(`${server}${path}`, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {})
    },
    body: body ? JSON.stringify(body) : null
  })
  let payload = null
  try {
    payload = await response.json()
  } catch { /* empty or non-JSON body */ }
  if (!response.ok) {
    const message = payload?.message || payload?.error || `${response.status}`
    const error = new Error(message)
    error.status = response.status
    throw error
  }
  return payload
}

// -> { token, clientId }
export async function syncLogin(server, username, password, clientLabel = 'Kelma Language Learning Extension') {
  const data = await request(server, '/v2/auth/login', {
    method: 'POST',
    body: { username, password, client_label: clientLabel }
  })
  if (typeof data?.token !== 'string' || !data.token) throw new Error('The sync server did not return a token.')
  return { token: data.token, clientId: String(data.client_id || '') }
}

// Custom (self-hosted) servers only; Kelma-hosted accounts are made on kelma.tech.
export async function syncRegister(server, username, password) {
  await request(server, '/v2/auth/register', { method: 'POST', body: { username, password } })
  return syncLogin(server, username, password)
}

export async function syncLogout(server, token) {
  await request(server, '/v2/auth/logout', { method: 'POST', token }).catch(() => {})
}

// The account's decks on the server, by name.
export async function syncDecks(server, token) {
  const data = await request(server, '/v2/summary/decks', { token })
  return (Array.isArray(data?.decks) ? data.decks : []).map(deck => String(deck?.name || '').trim()).filter(Boolean)
}

export async function syncStudyCard(server, token, card) {
  const result = await request(server, '/v2/immersion/cards', { method: 'POST', token, body: card })
  if (result?.note_guid !== card.note.guid) throw new Error('The sync server did not acknowledge this card.')
  return result
}
