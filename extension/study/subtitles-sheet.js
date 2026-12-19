import { ensureLibrarySource, libraryLink, saveLibrarySubtitles } from '../lib/kelma-library.js'
import { generateKelmaSubtitles } from '../lib/kelma-subtitles.js'
import { requestSiteAccess } from '../lib/overlay-bridge.js'
import { scanPage, summarize } from '../lib/detect.js'
import { languageCode, languageName } from '../lib/languages.js'
import { cuesToSrt, parseAnySubtitles, parseSubtitles } from '../lib/subtitles.js'

const api = globalThis.browser ?? globalThis.chrome

// A choice in the sheet: an icon from the panel's sprite, a title, a detail, ›.
function optionButton(icon, { go = true } = {}) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'option'
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('class', 'ico')
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use')
  use.setAttribute('href', `#i-${icon}`)
  svg.append(use)
  const text = document.createElement('span')
  const title = document.createElement('strong')
  const detail = document.createElement('span')
  detail.className = 'fine'
  text.append(title, detail)
  const arrow = document.createElement('span')
  arrow.className = 'go'
  arrow.setAttribute('aria-hidden', 'true')
  arrow.textContent = go ? '›' : ''
  button.append(svg, text, arrow)
  return button
}
const $ = id => document.getElementById(id)
const sheet = () => $('subtitles-dialog')

// The Subtitles sheet: the video's own subtitles, subtitles Kelma makes, or a
// file. With a Kelma account, what's made or uploaded is saved with the video
// in the learner's library.
// onMaking({ percent }) while Kelma makes subtitles (null when done), for the panel's Subtitles button.
export function createSubtitlesSheet({ state, readTracks, cuesOfTrack, setTrack, run, status, onMaking = () => {}, allowAccess = () => {}, lookAgain = async () => {} }) {
  let job = null // the subtitles Kelma is making: an AbortController
  let making = null // { message, percent, started }
  let clock = 0

  // The step, how far along and the time so far, so a slow step still shows it's running.
  function showProgress() {
    if (!making) return
    const seconds = Math.floor((Date.now() - making.started) / 1000)
    const parts = [making.percent ? `${making.percent}%` : '', `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`].filter(Boolean)
    $('subtitle-dialog-status').textContent = `${making.message} · ${parts.join(' · ')}`
  }
  const progress = (message, percent) => {
    making ??= { message: '', percent: 0, started: Date.now() }
    making.message = message || making.message || 'Making subtitles…'
    if (Number.isFinite(percent)) making.percent = Math.max(0, Math.min(99, Math.round(percent)))
    $('generate-progress').hidden = false
    $('generate-bar').style.width = `${Math.max(4, making.percent)}%`
    showProgress()
    onMaking({ percent: making.percent })
  }

  function render(busy) {
    const { kelma, page, study } = state()
    const canMake = Boolean(kelma && page?.youtubeId)
    $('play-file-note').hidden = Boolean(page?.local)
    $('subtitle-make').hidden = !canMake
    $('dialect-field').hidden = languageCode(study.from) !== 'ar' || sheet().querySelector('input[name="subtitle-method"]:checked').value !== 'speech'
    $('generate-subtitles').hidden = Boolean(job)
    $('generate-subtitles').disabled = busy
    $('generate-progress').hidden = !job
    $('make-unavailable').hidden = !(kelma && page && !page.youtubeId && !page.local)
    $('make-unavailable').textContent = 'Kelma can make subtitles for YouTube videos.'
    $('subtitle-file').disabled = busy
    $('upload-note').textContent = `SRT, VTT, ASS, TTML · or drop it here or on the video${kelma && !page?.local ? ' · saved with this video in your library' : ''}`
    for (const button of $('subtitle-found-list').querySelectorAll('button')) button.disabled = busy
  }

  function option({ icon, title, detail, load }) {
    const button = optionButton(icon)
    button.querySelector('strong').textContent = title
    button.querySelector('.fine').textContent = detail
    button.addEventListener('click', () => void run(load, { inDialog: true }))
    return button
  }

  // The subtitles this video has: YouTube's captions, the page's own tracks.
  // Always said: what was found, or why nothing was (and what to do).
  const note = text => { $('subtitle-found-note').textContent = text; $('subtitle-found-note').hidden = !text }
  async function listFound(tab) {
    const list = $('subtitle-found-list')
    list.replaceChildren()
    const { kelma, page, study, embedded = [], access } = state()
    $('subtitle-access').hidden = !access
    $('subtitle-look-again').hidden = Boolean(access) || !page
    if (access) {
      $('subtitle-access').textContent = access.label
      note(access.all
        ? 'Kelma can’t see this tab yet. Allow it, and it finds the subtitles the page’s player loads.'
        : 'Kelma needs access to this site to find its subtitles and show them on the video.')
      return
    }
    if (!tab || !page) { note('Open a page with a video to find its subtitles.'); return }
    note('Looking…')
    // Kelma's player: the subtitle tracks inside the file.
    if (page.local) {
      list.append(...embedded.slice(0, 12).map(item => option({
        icon: 'captions',
        title: item.forced ? `${item.name} (forced)` : item.name,
        detail: 'In the file',
        load: async () => {
          const cues = parseAnySubtitles(item.text).slice(0, 10_000)
          if (!cues.length) throw new Error('No subtitle lines were found in that track.')
          await setTrack({ cues, title: `${item.name} · in the file`, lang: languageCode(item.lang) }, tab)
        }
      })))
      note(embedded.length ? '' : 'No subtitle tracks inside this file. Upload its subtitle file below.')
      return
    }
    const choices = []
    const code = languageCode(study.from)
    const pageTracks = (await readTracks(tab))
    // (Kelma's server: only when the page doesn't give YouTube's captions in the language.)
    if (kelma && page.youtubeId && code && !pageTracks.some(item => item.youtube && languageCode(item.lang) === code)) {
      choices.push({
        icon: 'captions',
        title: `${study.from} captions from YouTube`,
        detail: 'Machine-translated if the video has none in this language.',
        load: async () => {
          const youtube = await kelma.youtubeSubtitles(page.youtubeId, code)
          const cues = youtube ? parseSubtitles(youtube.srt) : []
          if (!cues.length) throw new Error(`This video has no ${study.from} captions on YouTube.`)
          void kelma.saveSubtitles(page.sourceKey, youtube.srt, { language: code, source: 'youtube' }).catch(() => {})
          await setTrack({ cues, title: `${study.from} · YouTube captions${youtube.machine ? ' (translated)' : ''}`, lang: code }, tab)
        }
      })
    }
    // The language studied first, then the learner's own.
    const rank = track => [code, languageCode(study.to)].indexOf(languageCode(track.lang)) >>> 0
    for (const track of pageTracks.sort((a, b) => rank(a) - rank(b))) {
      const name = track.youtube ? track.label || languageName(track.lang) : languageName(track.lang) || track.label || 'Subtitles'
      const service = { netflix: 'Netflix', prime: 'Prime Video', disney: 'Disney+', youtube: 'YouTube', jellyfin: 'Jellyfin', plex: 'Plex' }[track.service]
      const where = service ? `from ${service}` : 'from the page'
      choices.push({
        icon: 'captions',
        // (A label that's only the language's code says nothing more.)
        title: track.label && track.label !== name && !/^[a-z]{2,3}(?:[-_][A-Za-z]{2,4})?$/.test(track.label) ? `${name} · ${track.label}` : name,
        detail: where[0].toUpperCase() + where.slice(1),
        load: async () => {
          // A streaming service's file host: asked for straight from the click, as browsers require.
          const access = track.url && !track.youtube ? requestSiteAccess([new URL(track.url).origin]) : null
          if (access && !(await access)) throw new Error(`Kelma needs access to ${new URL(track.url).hostname} to read these subtitles.`)
          const cues = await cuesOfTrack(track)
          if (!cues.length) throw new Error('No subtitle lines were found in that track.')
          await setTrack({ cues, title: `${name} · ${where}`, lang: languageCode(track.lang) }, tab)
        }
      })
    }
    list.append(...choices.slice(0, 12).map(option))
    note(choices.length ? ''
      : page.youtubeId ? 'YouTube lists no captions for this video yet. Let it play a moment, then Look again.'
        : 'None found yet. Start the video (many players load their subtitles when it plays), then Look again.')
  }
  $('subtitle-access').addEventListener('click', () => allowAccess())
  $('subtitle-look-again').addEventListener('click', () => void run(async () => {
    note('Looking…')
    await lookAgain()
    await listFound(state().tab)
  }, { inDialog: true }))

  // ---- Save to the Kelma library: the page's media (Kelma accounts) ----
  const KELMA = 'https://kelma.tech'
  const WHY = { protected: 'Protected by the site (DRM): it can’t be saved', live: 'A live stream: it can’t be saved', dash: 'A DASH stream: Kelma can’t save these yet', platform: 'From a platform that doesn’t allow saving' }
  const duration = seconds => {
    if (!Number.isFinite(seconds) || seconds <= 0) return ''
    const total = Math.round(seconds)
    return total >= 3600 ? `${Math.floor(total / 3600)}:${String(Math.floor(total / 60) % 60).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}` : `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
  }
  async function listMedia(tab) {
    const box = $('library-list')
    box.replaceChildren()
    $('library-save').hidden = true
    const { kelma, page } = state()
    if (!kelma || !tab?.id || page?.local) return
    const results = await api.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: scanPage }).catch(() => [])
    const found = summarize(results.map(result => result?.result).filter(Boolean), { tabUrl: tab.url, tabTitle: tab.title })
    const items = found.candidates.slice(0, 6)
    for (const item of items) {
      const button = optionButton(item.kind === 'audio' ? 'mic' : item.kind === 'youtube' ? 'play' : 'film', { go: !item.blocked })
      button.disabled = Boolean(item.blocked)
      button.querySelector('strong').textContent = item.kind === 'youtube' ? item.label : (item.label || found.page.title || item.host)
      const kind = { youtube: 'YouTube video, saved as a link', hls: 'Video stream', video: 'Video', audio: 'Audio' }[item.kind] || 'Media'
      button.querySelector('.fine').textContent = item.blocked ? WHY[item.blocked] || 'It can’t be saved' : [kind, duration(item.duration), item.kind === 'youtube' ? '' : item.host].filter(Boolean).join(' · ')
      button.addEventListener('click', () => void save(item, found))
      box.append(button)
    }
    const note = found.blockedFrames.length && !items.length
      ? 'The video plays in another site’s player: allow Kelma there (Subtitles asks) to see it.'
      : found.hints.includes('segments_only') ? 'Start the video (or reload the page) so Kelma sees what it plays.' : ''
    $('library-note').textContent = note
    $('library-note').hidden = !note
    $('library-save').hidden = !items.length && !note
  }

  // The media goes to kelma.tech's import page as a job it takes once.
  async function save(item, found) {
    const id = crypto.randomUUID()
    const job = {
      id, createdAt: Date.now(), action: 'library', kind: item.kind, url: item.url,
      referrer: item.referrer || found.page.url, pageUrl: found.page.url,
      title: (item.kind === 'youtube' ? item.label : found.page.title) || item.label || item.host,
      duration: Number.isFinite(item.duration) ? item.duration : null, height: item.height || 0,
      pageLang: found.page.lang || '', subtitles: item.kind === 'youtube' ? [] : found.subtitles.slice(0, 20)
    }
    await api.storage.session.set({ [`job:${id}`]: job })
    sheet().close()
    $('import-page').textContent = job.title
    $('import-frame').src = `${KELMA}/import?embed=1#job=${id}`
    $('import-dialog').showModal()
  }
  $('import-dialog').addEventListener('close', () => { $('import-frame').removeAttribute('src') })

  async function open() {
    const { page, tab, title } = state()
    $('subtitles-page').textContent = title || page?.page || ''
    $('subtitles-dialog-error').hidden = true
    if (!sheet().open) sheet().showModal()
    render(false)
    await Promise.all([listFound(tab), listMedia(tab)])
    render(false)
  }

  // Kelma accounts: the video goes into the library with its subtitles.
  async function saveWithVideo(cues, signal) {
    const { kelma, kelmaToken, tab, page } = state()
    if (!kelma || page?.local) return
    const source = libraryLink(tab)
    await saveLibrarySubtitles({ token: kelmaToken, source, srtText: cuesToSrt(cues), signal })
  }

  async function upload(file) {
    if (!file) return
    if (!/\.(srt|vtt|ass|ssa|ttml|dfxp|xml|sbv)$/i.test(file.name)) throw new Error('Choose a subtitle file (SRT, VTT, ASS, TTML).')
    if (file.size > 4 * 1024 * 1024) throw new Error('That file is over 4 MB. Is it a subtitle file?')
    const cues = parseAnySubtitles(await file.text()).slice(0, 10_000)
    if (!cues.length) throw new Error('No subtitle lines were found in that file.')
    const { tab } = state()
    await saveWithVideo(cues)
    await setTrack({ cues, title: `${file.name.replace(/\.[a-z]+$/i, '')} · uploaded` }, tab)
    status(state().kelma && !state().page?.local ? 'Saved with the video in your Kelma library.' : 'Subtitles loaded for this tab.')
  }

  async function make() {
    const { kelmaToken, study, tab, dialect = '' } = state()
    const method = sheet().querySelector('input[name="subtitle-method"]:checked').value
    const arabic = languageCode(study.from) === 'ar'
    const model = method === 'speech' && arabic ? $('subtitle-dialect').value : ''
    const language = model ? '' : languageCode(study.from)
    const controller = new AbortController()
    job = controller
    render(true)
    clock = setInterval(showProgress, 1000)
    progress('Saving the video to your library…')
    try {
      await ensureLibrarySource({ token: kelmaToken, source: libraryLink(tab), signal: controller.signal })
      progress(method === 'speech' ? 'Kelma is listening to the video…' : 'Kelma is reading the screen…')
      const srt = await generateKelmaSubtitles({
        token: kelmaToken, address: tab.url, method, model, language, dialect,
        languageName: language ? languageName(language) : '', signal: controller.signal,
        onProgress: ({ progress: percent, message }) => progress(message, percent)
      })
      const cues = parseSubtitles(srt)
      if (!cues.length) throw new Error('Kelma didn’t find any speech to write down.')
      await setTrack({ cues, title: `${study.from || 'Subtitles'} · ${method === 'speech' ? 'from the speech' : 'from the picture'}`, lang: language }, tab)
      status('Subtitles made and saved with the video in your library.')
    } catch (err) {
      if (!controller.signal.aborted) throw err
      status('Stopped waiting. Kelma may still finish them; they’ll load next time.')
    } finally {
      job = null
      making = null
      clearInterval(clock)
      onMaking(null)
      $('generate-progress').hidden = true
      $('generate-bar').style.width = '4%'
      render(false)
    }
  }

  sheet().addEventListener('change', event => {
    if (event.target.id === 'subtitle-file') {
      const file = event.target.files[0]
      event.target.value = ''
      void run(() => upload(file), { inDialog: true })
    } else {
      render(false)
    }
  })
  const drop = $('subtitle-drop')
  drop.addEventListener('dragover', event => { event.preventDefault(); drop.classList.add('over') })
  drop.addEventListener('dragleave', () => drop.classList.remove('over'))
  drop.addEventListener('drop', event => {
    event.preventDefault()
    drop.classList.remove('over')
    const file = event.dataTransfer?.files?.[0]
    if (file) void run(() => upload(file), { inDialog: true })
  })
  $('generate-subtitles').addEventListener('click', () => void run(make, { inDialog: true }))
  $('stop-subtitle-wait').addEventListener('click', () => job?.abort())
  sheet().addEventListener('close', () => { $('subtitles-dialog-error').hidden = true })

  return {
    open,
    render,
    upload,
    close: () => { if (sheet().open) sheet().close() },
    cancel: () => job?.abort()
  }
}
