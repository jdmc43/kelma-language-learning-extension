import { kelmaRequest, pollDelay, youtubeSource } from './kelma-subtitles.js'

const UPLOAD = '/instance-storage/upload-video'
const STORAGE = '/instance-storage/status'
const MAX_FILE_SIZE = 64 * 1024 * 1024

export function libraryLink({ url, title } = {}) {
  const youtube = youtubeSource(url)
  if (youtube) return { kind: 'url', value: youtube.youtubeUrl, label: String(title || 'YouTube video').slice(0, 240) }
  let page
  try { page = new URL(url) } catch { /* no active web page */ }
  if (!page || !['http:', 'https:'].includes(page.protocol) || page.username || page.password) {
    throw new Error('Open the video’s web page, or choose the original local media file to save it to Kelma.')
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

export async function uploadLibraryVideo({ token, file, signal, onProgress = () => {} }, {
  fetcher = fetch, delay = pollDelay, now = Date.now
} = {}) {
  if (!file?.size || file.size > MAX_FILE_SIZE) throw new Error('Choose a non-empty media file up to 64 MB.')
  const request = (path, body, uploadSignal = signal) => kelmaRequest(path, {
    token, signal: uploadSignal, body: body && !(body instanceof FormData) ? JSON.stringify(body) : body
  }, fetcher)
  const before = await request(STORAGE)
  if (before?.currentUpload && before.currentUpload.phase !== 'error') throw new Error('Another Kelma video upload is already running. Wait for it to finish.')
  if (!Array.isArray(before?.videos)) throw new Error('Kelma could not load your cloud videos.')
  const oldIds = new Set(before.videos.map(video => video.id))
  const fileName = file.name?.trim() || 'video.mp4'
  const started = await request(`${UPLOAD}/init`, { fileName, title: fileName, sizeBytes: file.size })
  const id = started?.uploadId
  const chunkSize = Number(started?.chunkSizeBytes)
  if (typeof id !== 'string' || !id || !Number.isInteger(chunkSize) || chunkSize <= 0 || chunkSize > MAX_FILE_SIZE) {
    throw new Error('Kelma did not start the cloud upload.')
  }
  let finalizing = false
  try {
    for (let offset = 0; offset < file.size; offset += chunkSize) {
      const end = Math.min(file.size, offset + chunkSize)
      const form = new FormData()
      form.set('chunk', file.slice(offset, end), `${fileName}.part`)
      const received = await request(`${UPLOAD}/chunk?${new URLSearchParams({ uploadId: id, offset })}`, form)
      if (received?.receivedBytes !== end) throw new Error('Kelma did not confirm the uploaded bytes.')
      onProgress(`Uploading media · ${Math.round(end / file.size * 100)}%`)
    }
    finalizing = true // If this response is lost, the server may already be processing it.
    await request(`${UPLOAD}/complete`, { uploadId: id })
    const deadline = now() + 15 * 60 * 1000
    while (now() < deadline) {
      const state = await request(STORAGE)
      const pending = state?.currentUpload
      if (pending?.id === id && pending.phase === 'error') throw new Error('Kelma could not process this media file.')
      if (pending?.id !== id) {
        const matches = (state?.videos || []).filter(video => !oldIds.has(video.id) && video.originalName === fileName && video.sizeBytes === file.size)
        if (matches.length === 1) return matches[0]
        if (matches.length > 1) throw new Error('Several matching uploads appeared. Check your Kelma library before retrying.')
      }
      onProgress('Kelma is preparing the video…')
      await delay(signal)
    }
    throw new Error('The video is still processing. Check your Kelma library before retrying.')
  } catch (error) {
    if (!finalizing) await kelmaRequest(`${UPLOAD}/cancel`, { token, body: JSON.stringify({ uploadId: id }) }, fetcher).catch(() => {})
    throw error
  }
}
