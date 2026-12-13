// Small DOM helpers for the Card Maker (kelma.tech's components, without Vue):
// elements, and the heroicons kelma.tech's buttons use.

const SVG = 'http://www.w3.org/2000/svg'

// heroicons: solid (24/solid, filled) and outline (24/outline, stroked)
const SOLID = {
  flip: 'M15.97 2.47a.75.75 0 0 1 1.06 0l4.5 4.5a.75.75 0 0 1 0 1.06l-4.5 4.5a.75.75 0 1 1-1.06-1.06l3.22-3.22H7.5a.75.75 0 0 1 0-1.5h11.69l-3.22-3.22a.75.75 0 0 1 0-1.06Zm-7.94 9a.75.75 0 0 1 0 1.06l-3.22 3.22H16.5a.75.75 0 0 1 0 1.5H4.81l3.22 3.22a.75.75 0 1 1-1.06 1.06l-4.5-4.5a.75.75 0 0 1 0-1.06l4.5-4.5a.75.75 0 0 1 1.06 0Z',
  redo: 'M4.755 10.059a7.5 7.5 0 0 1 12.548-3.364l1.903 1.903h-3.183a.75.75 0 1 0 0 1.5h4.992a.75.75 0 0 0 .75-.75V4.356a.75.75 0 0 0-1.5 0v3.18l-1.9-1.9A9 9 0 0 0 3.306 9.67a.75.75 0 1 0 1.45.388Zm15.408 3.352a.75.75 0 0 0-.919.53 7.5 7.5 0 0 1-12.548 3.364l-1.902-1.903h3.183a.75.75 0 0 0 0-1.5H2.984a.75.75 0 0 0-.75.75v4.992a.75.75 0 0 0 1.5 0v-3.18l1.9 1.9a9 9 0 0 0 15.059-4.035.75.75 0 0 0-.53-.918Z',
  reject: 'M5.47 5.47a.75.75 0 0 1 1.06 0L12 10.94l5.47-5.47a.75.75 0 1 1 1.06 1.06L13.06 12l5.47 5.47a.75.75 0 1 1-1.06 1.06L12 13.06l-5.47 5.47a.75.75 0 0 1-1.06-1.06L10.94 12 5.47 6.53a.75.75 0 0 1 0-1.06Z',
  accept: 'M19.916 4.626a.75.75 0 0 1 .208 1.04l-9 13.5a.75.75 0 0 1-1.154.114l-6-6a.75.75 0 0 1 1.06-1.06l5.353 5.353 8.493-12.74a.75.75 0 0 1 1.04-.207Z',
  prev: 'M7.72 12.53a.75.75 0 0 1 0-1.06l7.5-7.5a.75.75 0 1 1 1.06 1.06L9.31 12l6.97 6.97a.75.75 0 1 1-1.06 1.06l-7.5-7.5Z',
  next: 'M16.28 11.47a.75.75 0 0 1 0 1.06l-7.5 7.5a.75.75 0 0 1-1.06-1.06L14.69 12 7.72 5.03a.75.75 0 0 1 1.06-1.06l7.5 7.5Z',
  speaker: 'M13.5 4.06c0-1.336-1.616-2.005-2.56-1.06l-4.5 4.5H4.508c-1.141 0-2.318.664-2.66 1.905A9.76 9.76 0 0 0 1.5 12c0 .898.121 1.768.35 2.595.341 1.24 1.518 1.905 2.659 1.905h1.93l4.5 4.5c.945.945 2.561.276 2.561-1.06V4.06ZM18.584 5.106a.75.75 0 0 1 1.06 0c3.808 3.807 3.808 9.98 0 13.788a.75.75 0 0 1-1.06-1.06 8.25 8.25 0 0 0 0-11.668.75.75 0 0 1 0-1.06Z M15.932 7.757a.75.75 0 0 1 1.061 0 6 6 0 0 1 0 8.486.75.75 0 0 1-1.06-1.061 4.5 4.5 0 0 0 0-6.364.75.75 0 0 1 0-1.06Z',
  stop: 'M4.5 7.5a3 3 0 0 1 3-3h9a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-9a3 3 0 0 1-3-3v-9Z',
  updown: 'M11.47 4.72a.75.75 0 0 1 1.06 0l3.75 3.75a.75.75 0 0 1-1.06 1.06L12 6.31 8.78 9.53a.75.75 0 0 1-1.06-1.06l3.75-3.75Zm-3.75 9.75a.75.75 0 0 1 1.06 0L12 17.69l3.22-3.22a.75.75 0 1 1 1.06 1.06l-3.75 3.75a.75.75 0 0 1-1.06 0l-3.75-3.75a.75.75 0 0 1 0-1.06Z'
}
const OUTLINE = {
  photo: 'm2.25 15.75 5.159-5.159a2.25 2.25 0 0 1 3.182 0l5.159 5.159m-1.5-1.5 1.409-1.409a2.25 2.25 0 0 1 3.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 0 0 1.5-1.5V6a1.5 1.5 0 0 0-1.5-1.5H3.75A1.5 1.5 0 0 0 2.25 6v12a1.5 1.5 0 0 0 1.5 1.5Zm10.5-11.25h.008v.008h-.008V8.25Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Z',
  sparkles: 'M9.813 15.904 9 18.75l-.813-2.846a4.5 4.5 0 0 0-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 0 0 3.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 0 0 3.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 0 0-3.09 3.09ZM18.259 8.715 18 9.75l-.259-1.035a3.375 3.375 0 0 0-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 0 0 2.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 0 0 2.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 0 0-2.456 2.456ZM16.894 20.567 16.5 21.75l-.394-1.183a2.25 2.25 0 0 0-1.423-1.423L13.5 18.75l1.183-.394a2.25 2.25 0 0 0 1.423-1.423l.394-1.183.394 1.183a2.25 2.25 0 0 0 1.423 1.423l1.183.394-1.183.394a2.25 2.25 0 0 0-1.423 1.423Z',
  search: 'm21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z',
  close: 'M6 18 18 6M6 6l12 12',
  check: 'm4.5 12.75 6 6 9-13.5',
  link: 'M13.19 8.688a4.5 4.5 0 0 1 1.242 7.244l-4.5 4.5a4.5 4.5 0 0 1-6.364-6.364l1.757-1.757m13.35-.622 1.757-1.757a4.5 4.5 0 0 0-6.364-6.364l-4.5 4.5a4.5 4.5 0 0 0 1.242 7.244',
  refresh: 'M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99'
}

export function icon(name, size = 20, className = '') {
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('aria-hidden', 'true')
  if (className) svg.setAttribute('class', className)
  if (OUTLINE[name]) {
    svg.setAttribute('fill', 'none')
    svg.setAttribute('stroke', 'currentColor')
    svg.setAttribute('stroke-width', '1.5')
    const path = document.createElementNS(SVG, 'path')
    path.setAttribute('stroke-linecap', 'round')
    path.setAttribute('stroke-linejoin', 'round')
    path.setAttribute('d', OUTLINE[name])
    svg.append(path)
    return svg
  }
  svg.setAttribute('fill', 'currentColor')
  for (const d of SOLID[name].split(' M').map((part, i) => (i ? `M${part}` : part))) {
    const path = document.createElementNS(SVG, 'path')
    path.setAttribute('fill-rule', 'evenodd')
    path.setAttribute('clip-rule', 'evenodd')
    path.setAttribute('d', d)
    svg.append(path)
  }
  return svg
}

export const el = (tag, className, text) => {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined && text !== null) node.textContent = text
  return node
}

/** A button: { text, title, label (aria), icon, size, onClick, disabled, stop (stopPropagation) }. */
export function button(className, { text, title, label, icon: name, size = 16, onClick, disabled = false, stop = false } = {}) {
  const node = el('button', className)
  node.type = 'button'
  if (title) node.title = title
  if (label || title) node.setAttribute('aria-label', label || title)
  if (name) node.append(icon(name, size))
  if (text !== undefined && text !== null) node.append(text)
  node.disabled = disabled
  if (onClick) node.addEventListener('click', event => { if (stop) event.stopPropagation(); onClick(event) })
  return node
}

/** A dialog over the panel (kelma.tech's modals): closes on Escape and a click outside. */
export function overlay(className, { onClose, label }) {
  const back = el('div', `cm-overlay ${className}`)
  back.setAttribute('role', 'presentation')
  back.addEventListener('click', event => { if (event.target === back) onClose() })
  const keydown = event => { if (event.key === 'Escape') onClose(event) }
  document.addEventListener('keydown', keydown)
  document.body.append(back)
  return {
    back,
    remove() { document.removeEventListener('keydown', keydown); back.remove() },
    label
  }
}

/** Public image credit, with only safe https links (kelma.tech's normalizeImageAttribution). */
export function imageAttribution(raw) {
  const row = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const text = String(row.text || row.attribution || '').trim().slice(0, 500)
  if (!text) return null
  const safeUrl = value => {
    try {
      const url = new URL(String(value || ''))
      return url.protocol === 'https:' && !url.username && !url.password ? url.toString() : ''
    } catch { return '' }
  }
  const sourceUrl = safeUrl(row.sourceUrl)
  const license = String(row.license || '').trim().slice(0, 200)
  const licenseUrl = safeUrl(row.licenseUrl)
  return { text, ...(sourceUrl ? { sourceUrl } : {}), ...(license ? { license } : {}), ...(licenseUrl ? { licenseUrl } : {}) }
}

/** An image credit's text and its Source / License links. */
export function creditBlock(attribution, className = 'kcard-credit') {
  const credit = imageAttribution(attribution)
  if (!credit) return null
  const box = el('div', className)
  box.append(el('p', '', credit.text))
  if (credit.sourceUrl || credit.licenseUrl) {
    const links = el('p', 'kcard-credit-links')
    const link = (href, text) => {
      const a = el('a', '', text)
      a.href = href
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
      a.addEventListener('click', event => event.stopPropagation())
      return a
    }
    if (credit.sourceUrl) links.append(link(credit.sourceUrl, 'Source'))
    if (credit.licenseUrl) links.append(link(credit.licenseUrl, credit.license || 'License'))
    box.append(links)
  }
  return box
}

/** Calls fn after `wait` ms of quiet, or at most `maxWait` ms after the first call (vueuse's watchDebounced). */
export function debounced(fn, wait, maxWait = Infinity) {
  let timer = 0
  let first = 0
  return (...args) => {
    const now = Date.now()
    if (!first) first = now
    clearTimeout(timer)
    const delay = Math.max(0, Math.min(wait, first + maxWait - now))
    timer = setTimeout(() => { first = 0; fn(...args) }, delay)
  }
}
