// Kelma's PDF view (pdf.html?file=<url>): draws the PDF with pdf.js
// and a text layer over each page, so reading mode (page-words.js) can
// colour and tap its words — the browsers' own PDF viewers can't be reached by
// extensions. The PDF is read by the learner's browser; nothing is uploaded.
import * as pdfjs from './vendor/pdfjs/pdf.min.mjs'

const api = globalThis.browser ?? globalThis.chrome
const $ = id => document.getElementById(id)
pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href

const file = new URLSearchParams(location.search).get('file') || ''
const MAX_BYTES = 200 * 1024 * 1024
let pdf = null
let zoom = 0 // 0: fit the width
const pages = []

function fileName(url) {
  try { return decodeURIComponent(new URL(url).pathname.split('/').pop() || '') || new URL(url).hostname } catch { return 'PDF' }
}

function showMessage(text, { allow = false } = {}) {
  $('message').hidden = !text
  $('message-text').textContent = text
  $('allow').hidden = !allow
}

async function hasAccess(origin) {
  if (!api.permissions?.contains) return true
  return api.permissions.contains({ origins: [`${origin}/*`] }).catch(() => true)
}

async function readFile() {
  const url = new URL(file)
  if (!/^https?:$/.test(url.protocol)) throw new Error('Kelma can only open PDFs from the web.')
  if (!(await hasAccess(url.origin))) {
    const error = new Error(`Kelma needs your permission to open PDFs from ${url.hostname}.`)
    error.needsAccess = url.origin
    throw error
  }
  const response = await fetch(file, { credentials: 'include' })
  if (!response.ok) throw new Error(`The PDF could not be loaded (HTTP ${response.status}).`)
  const length = Number(response.headers.get('content-length') || 0)
  if (length > MAX_BYTES) throw new Error('This PDF is too large for Kelma (over 200 MB).')
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (String.fromCharCode(...bytes.slice(0, 5)) !== '%PDF-') throw new Error('This address doesn’t return a PDF.')
  return bytes
}

function scaleFor(page) {
  const base = page.getViewport({ scale: 1 })
  const available = Math.min(document.documentElement.clientWidth - 24, 1400)
  const fit = Math.max(0.5, Math.min(2.5, available / base.width))
  return zoom || fit
}

// Each page is a box of the right size at once; its canvas and text layer are
// drawn when it comes near the screen.
function layout() {
  for (const entry of pages) {
    const viewport = entry.page.getViewport({ scale: scaleFor(entry.page) })
    entry.box.style.width = `${Math.floor(viewport.width)}px`
    entry.box.style.height = `${Math.floor(viewport.height)}px`
    entry.box.style.setProperty('--scale-factor', String(viewport.scale))
    if (entry.scale !== viewport.scale) { entry.drawn = false; entry.scale = viewport.scale }
  }
  for (const entry of pages) if (entry.visible && !entry.drawn) void draw(entry)
}

async function draw(entry) {
  if (entry.drawing) return
  entry.drawing = true
  try {
    const viewport = entry.page.getViewport({ scale: entry.scale })
    const ratio = window.devicePixelRatio || 1
    const canvas = document.createElement('canvas')
    canvas.width = Math.floor(viewport.width * ratio)
    canvas.height = Math.floor(viewport.height * ratio)
    const context = canvas.getContext('2d')
    await entry.page.render({ canvasContext: context, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : null }).promise
    const text = document.createElement('div')
    text.className = 'textLayer'
    await new pdfjs.TextLayer({ textContentSource: entry.page.streamTextContent(), container: text, viewport }).render()
    entry.box.replaceChildren(canvas, text)
    entry.drawn = true
  } catch (error) {
    console.warn('Kelma PDF view: page', entry.number, error)
  } finally {
    entry.drawing = false
  }
}

const observer = new IntersectionObserver(entries => {
  for (const item of entries) {
    const entry = pages.find(page => page.box === item.target)
    if (!entry) continue
    entry.visible = item.isIntersecting
    if (entry.visible && !entry.drawn) void draw(entry)
  }
}, { rootMargin: '1200px 0px' })

async function open() {
  $('original').href = file
  const name = fileName(file)
  $('title').textContent = name
  document.title = `${name} · Kelma`
  try {
    showMessage('')
    const data = await readFile()
    pdf = await pdfjs.getDocument({
      data,
      cMapUrl: new URL('./vendor/pdfjs/cmaps/', import.meta.url).href,
      cMapPacked: true,
      standardFontDataUrl: new URL('./vendor/pdfjs/standard_fonts/', import.meta.url).href,
      isEvalSupported: false
    }).promise
    const { info } = await pdf.getMetadata().catch(() => ({}))
    const title = String(info?.Title || '').trim()
    if (title) { $('title').textContent = title; document.title = `${title} · Kelma` }
    $('count').textContent = `${pdf.numPages} page${pdf.numPages === 1 ? '' : 's'}`
    const container = $('pages')
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number)
      const box = document.createElement('div')
      box.className = 'page'
      box.dataset.page = String(number)
      container.append(box)
      pages.push({ number, page, box, drawn: false, drawing: false, visible: false, scale: 0 })
      observer.observe(box)
    }
    layout()
  } catch (error) {
    showMessage(String(error?.message || 'The PDF could not be opened.'), { allow: Boolean(error?.needsAccess) })
    $('allow').onclick = async () => {
      const granted = await api.permissions.request({ origins: [`${error.needsAccess}/*`] }).catch(() => false)
      if (granted) location.reload()
    }
  }
}

let resizeTimer = 0
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (!zoom) layout() }, 200) })
$('zoom-in').addEventListener('click', () => { zoom = Math.min(4, (zoom || pages[0]?.scale || 1) * 1.2); layout() })
$('zoom-out').addEventListener('click', () => { zoom = Math.max(0.4, (zoom || pages[0]?.scale || 1) / 1.2); layout() })
$('zoom-fit').addEventListener('click', () => { zoom = 0; layout() })

void open()
