const ENDPOINT = '/generate-subtitles'
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com', 'youtu.be'])

export function youtubeSource(address) {
  let url
  try { url = new URL(address) } catch { return null }
  if (url.protocol !== 'https:' || !YOUTUBE_HOSTS.has(url.hostname) || url.port || url.username || url.password) return null
  const id = url.hostname === 'youtu.be' ? url.pathname.slice(1)
    : url.pathname === '/watch' ? url.searchParams.get('v')
      : /^\/(?:shorts|live|embed|v)\/([^/]+)\/?$/.exec(url.pathname)?.[1]
  if (!/^[A-Za-z0-9_-]{11}$/.test(id || '')) return null
  return { sourceKey: `youtube:${id}`, youtubeUrl: `https://www.youtube.com/watch?v=${id}` }
}

export async function kelmaRequest(path, { token, body, signal }, fetcher = fetch) {
  const timeout = AbortSignal.timeout(body instanceof FormData ? 180_000 : 30_000)
  const response = await fetcher(`https://kelma.tech/async/user${path}`, {
    method: body ? 'POST' : 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store',
    headers: { authorization: `Bearer ${token}`, ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {}) },
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    body
  })
  const data = await response.json().catch(() => null)
  if (response.status === 401) throw new Error('Kelma sign-in expired. Sign out and sign back in.')
  if (response.status === 402 || response.status === 403) throw new Error('This Kelma feature requires eligible paid or granted access.')
  if (!response.ok) throw new Error(typeof data?.error === 'string' ? data.error.replaceAll(token, '[redacted]').slice(0, 300) : `Kelma request failed (${response.status}).`)
  return data
}

export function pollDelay(signal) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const stop = () => { clearTimeout(timer); reject(signal.reason) }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop)
      resolve()
    }, 2000)
    signal?.addEventListener('abort', stop, { once: true })
  })
}

export async function generateKelmaSubtitles({
  token, address, cloudId, method = 'speech', language = '', languageName = '', model = '', signal, onProgress = () => {}
}, { fetcher = fetch, delay = pollDelay, now = Date.now } = {}) {
  if (!token) throw new Error('Sign in with a Kelma account to generate subtitles.')
  if (method !== 'speech' && method !== 'picture') throw new Error('Choose a supported subtitle method.')
  const picture = method === 'picture'
  const options = {
    method, model: picture ? '' : model.trim(),
    language: !picture && model ? '' : language.trim(),
    languageName: picture ? languageName.trim() : ''
  }
  const source = cloudId ? { sourceKey: `file:cloud:${cloudId}` } : youtubeSource(address)
  if (!source) throw new Error('Open a YouTube video in the active tab, or choose a local media file.')
  const endpoint = cloudId ? `/instance-storage/${encodeURIComponent(cloudId)}/generate-subtitles` : ENDPOINT
  const statusPath = cloudId ? '/instance-storage/subtitle-generation/status' : `${ENDPOINT}/status`
  const body = JSON.stringify({ ...source, ...options })
  const started = await kelmaRequest(endpoint, { token, body, signal }, fetcher)
  if (typeof started?.genId !== 'string' || !started.genId) throw new Error('Kelma did not start a subtitle job.')
  const url = `${statusPath}?${new URLSearchParams({ genId: started.genId })}`
  const deadline = now() + 20 * 60 * 1000
  while (now() < deadline) {
    await delay(signal)
    const job = await kelmaRequest(url, { token, signal }, fetcher)
    if (job?.status === 'done') {
      if (typeof job.srt !== 'string' || !job.srt.trim()) throw new Error('Kelma returned no subtitles.')
      return job.srt
    }
    if (job?.status === 'error') throw new Error(String(job.error || 'Kelma could not generate subtitles.').replaceAll(token, '[redacted]').slice(0, 300))
    onProgress({ progress: job?.progress, message: String(job?.message || 'Generating subtitles…').replaceAll(token, '[redacted]').slice(0, 200) })
  }
  throw new Error('Subtitle generation took too long to finish in this panel.')
}
