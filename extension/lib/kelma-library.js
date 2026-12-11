import { kelmaRequest, youtubeSource } from './kelma-subtitles.js'

export function libraryLink({ url, title } = {}) {
  const youtube = youtubeSource(url)
  if (youtube) return { kind: 'url', value: youtube.youtubeUrl, label: String(title || 'YouTube video').slice(0, 240) }
  let page
  try { page = new URL(url) } catch { /* no active web page */ }
  if (!page || !['http:', 'https:'].includes(page.protocol) || page.username || page.password) {
    throw new Error('Kelma can save videos from web pages only.')
  }
  return { kind: 'url', value: page.href, label: String(title || page.hostname).slice(0, 240) }
}

export function librarySourceKey(value) {
  return /^[A-Za-z0-9_-]{11}$/.test(value) ? `youtube:${value}` : youtubeSource(value)?.sourceKey || `file:${value}`
}

export async function ensureLibrarySource({ token, source, signal }, fetcher = fetch) {
  if (!token) throw new Error('Sign out and sign back in to connect your Kelma library.')
  const library = await kelmaRequest('/get-video-library', { token, signal }, fetcher)
  if (!Array.isArray(library?.sources)) throw new Error('Kelma could not load your video library.')
  const key = librarySourceKey(source.value)
  const existing = library.sources.find(row => typeof row?.value === 'string' && librarySourceKey(row.value) === key)
  // Keep the existing title, deck memberships and linked pages unchanged.
  if (existing) return existing
  const result = await kelmaRequest('/upsert-video-source', { token, signal, body: JSON.stringify({ source }) }, fetcher)
  if (!result?.source?.value) throw new Error('Kelma did not confirm the library entry.')
  return result.source
}

export async function saveLibrarySubtitles({ token, source, srtText, signal }, fetcher = fetch) {
  const saved = await ensureLibrarySource({ token, source, signal }, fetcher)
  const sourceKey = librarySourceKey(saved.value)
  const result = await kelmaRequest('/set-video-subtitles', {
    token, signal, body: JSON.stringify({ sourceKey, srtText, source: 'file' })
  }, fetcher)
  if (result?.ok !== true) throw new Error('Kelma did not confirm the subtitle track.')
  return saved
}
