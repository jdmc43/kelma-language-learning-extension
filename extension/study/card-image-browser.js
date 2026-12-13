// kelma.tech's "Choose another image" (ImageRegenerationModal, with
// useImageRegeneration): a card's picture swapped for one from Kelma's image
// cache (search, matching tags, AI / stock filters, image models), another free
// stock or cached one ("Find another"), or a new one from a generator with its
// prompt (which goes on in the background, on the card, with its progress).
import { button, creditBlock, el, icon, overlay } from './card-dom.js'

export const IMAGE_PROMPT_MAX_LENGTH = 240
export const normalizeImagePrompt = value => String(value || '').trim().replace(/\s+/g, ' ').slice(0, IMAGE_PROMPT_MAX_LENGTH)
export function defaultImagePrompt(card) {
  const found = [card?.image_prompt, card?.english_word, card?.english_tag, card?.non_english_word].find(value => normalizeImagePrompt(value))
  return normalizeImagePrompt(found || '')
}
const tagMatchLabel = type => (type === 'exact' ? 'Exact' : type === 'prefix' ? 'Prefix' : type === 'related' ? 'Related' : 'Fuzzy')
const providerLabel = provider => (provider === 'openrouter' ? 'OpenRouter' : provider === 'openai' ? 'OpenAI' : 'Kelma')
const sourceSummary = candidate => [candidate?.source?.label || 'Shared image', candidate?.source?.model].filter(Boolean).join(' · ')
function formatDate(value) {
  if (!value) return ''
  try { return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) } catch { return '' }
}

/** api(): Kelma's API; changed(): the Card Maker re-renders; timeline(card, stages): the card's progress. */
export function createCardImageBrowser({ api, changed, timeline }) {
  let modal = null
  let session = 0
  let busy = false
  let card = null
  let info = { sources: [], selectedSource: '' }
  let infoError = ''
  const s = {}
  let searchSequence = 0

  const modelOptions = () => [...new Set(s.candidates.filter(row => row.source?.kind === 'ai').map(row => String(row.source?.model || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b))
  const filtered = () => s.candidates.filter(row => {
    if (s.kind !== 'all' && row.source?.kind !== s.kind) return false
    return s.model === 'all' || row.source?.model === s.model
  })
  const selectedCandidate = () => s.candidates.find(row => row.id === s.selectedId) || null
  const generatorRow = () => (info?.sources || []).find(source => source.id === s.generator) || null
  function selectFirstVisible() {
    const rows = filtered()
    if (rows.some(row => row.id === s.selectedId)) return
    s.selectedId = rows.find(row => row.active)?.id || rows[0]?.id || ''
  }

  async function show(target) {
    if (busy || !target?.id || target.swappingImage) return
    const mine = ++session
    card = target
    info = { sources: [], selectedSource: '' }
    infoError = ''
    Object.assign(s, {
      tab: 'cache', query: String(card.english_tag || card.english_word || '').trim(), candidates: [], matchingTags: [], searchLoading: false,
      searchError: '', hasSearched: false, selectedId: '', kind: 'all', model: 'all', generatorQuery: '', prompt: defaultImagePrompt(card), generator: ''
    })
    modal = overlay('cib-overlay', { onClose: close })
    render()
    void search()
    try {
      const data = await api().imageGenerationOptions(card.deck_name || card.deckName || '')
      if (mine === session && modal) {
        info = data || { sources: [] }
        if (!s.generator) s.generator = info.selectedSource || info.sources?.[0]?.id || ''
        render()
      }
    } catch {
      if (mine === session && modal) { infoError = 'Generators are unavailable right now. Cached images can still be searched.'; render() }
    }
  }

  function close() {
    if (busy) return
    session++
    searchSequence++
    modal?.remove()
    modal = null
    infoError = ''
  }

  async function search() {
    if (!card?.id || s.searchLoading) return
    const mine = ++searchSequence
    s.searchLoading = true
    s.searchError = ''
    render()
    try {
      const data = await api().imageCacheSearch({ cardId: card.id, query: s.query.trim(), limit: 80 })
      if (mine !== searchSequence) return
      s.candidates = Array.isArray(data?.candidates) ? data.candidates.map(row => ({ ...row, previewFailed: false })) : []
      s.matchingTags = Array.isArray(data?.matchingTags) ? data.matchingTags.filter(row => row?.tag).slice(0, 18) : []
      s.query = data?.query || s.query
      s.hasSearched = true
      s.kind = 'all'
      s.model = 'all'
      s.selectedId = s.candidates.find(row => row.active)?.id || s.candidates[0]?.id || ''
    } catch (err) {
      if (mine === searchSequence) {
        s.searchError = err?.message || 'Could not search cached images.'
        s.candidates = []
        s.matchingTags = []
        s.selectedId = ''
        s.hasSearched = true
      }
    } finally {
      if (mine === searchSequence) { s.searchLoading = false; render() }
    }
  }

  async function apply(choice = {}) {
    const target = card
    if (!target?.id || target.swappingImage || busy) return
    const mine = session
    const generating = choice.mode === 'generate'
    const imagePrompt = generating ? normalizeImagePrompt(choice.imagePrompt) : ''
    // The new picture takes the old one's place (a scene card's is with the answer).
    const answerSide = target.image_source === 'scene' || target.image_side === 'answer'
    let progress = null
    busy = true
    infoError = ''
    Object.assign(target, { swappingImage: true, image_warning: '' })
    changed()
    if (generating) {
      // Generating goes on in the background, on the card: the browser closes.
      modal?.remove()
      modal = null
      session++
      busy = false
      progress = timeline(target, [{ key: 'image', label: 'Generating image' }])
    } else render()
    try {
      const data = await api().swapCardImage({
        cardId: target.id, mode: choice.mode || 'library', imageSource: choice.imageSource || '', imageCacheId: choice.imageCacheId || '', imagePrompt
      }) || {}
      if (data.ok) {
        Object.assign(target, {
          swappingImage: false, has_image: true, img_url: data.img_url, library_image_id: data.library_image_id ?? null,
          image_source: data.image_source || '', image_side: data.image_side !== undefined ? data.image_side : (answerSide ? 'answer' : null),
          image_attribution: data.image_attribution || null,
          ...(generating ? { image_prompt: normalizeImagePrompt(data.image_prompt || imagePrompt) } : {}),
          image_warning: ''
        })
        progress?.done()
        if (!generating && mine === session) { modal?.remove(); modal = null; session++ }
        return
      }
      const message = data.exhausted
        ? 'No different cached or stock image was found. Search the cache or choose a generator.'
        : data.error || 'Could not replace the image.'
      if (!generating && mine === session) infoError = message
      Object.assign(target, { swappingImage: false, ...(generating ? { image_warning: message } : {}) })
      progress?.fail()
    } catch (err) {
      const message = err?.message || 'Could not replace the image.'
      if (!generating && mine === session) infoError = message
      Object.assign(target, { swappingImage: false, image_warning: message })
      progress?.fail()
    } finally {
      if (!generating) busy = false
      changed()
      if (modal) render()
    }
  }

  function render() {
    if (!modal) return
    const section = el('section', 'cib')
    section.setAttribute('role', 'dialog')
    section.setAttribute('aria-modal', 'true')
    section.setAttribute('aria-labelledby', 'cib-title')
    const header = el('header', 'cib-head')
    const titles = el('div', 'cib-titles')
    const h2 = el('h2', '', 'Choose another image')
    h2.id = 'cib-title'
    titles.append(h2, el('p', '', card?.english_word || card?.english_tag || 'Current card'))
    header.append(titles, button('cib-x', { label: 'Close image browser', icon: 'close', size: 20, disabled: busy, onClick: close }))
    const nav = el('nav', 'cib-nav')
    for (const [tab, name, label] of [['cache', 'photo', 'Cache'], ['generate', 'sparkles', 'Generate']]) {
      nav.append(button(`cib-tab${s.tab === tab ? ' on' : ''}`, { icon: name, text: label, onClick: () => { s.tab = tab; render() } }))
    }
    const grid = el('div', 'cib-grid')
    grid.append(nav, s.tab === 'cache' ? cachePane() : generatePane())
    section.append(header, grid)
    // (Keep the search field's focus and caret while re-rendering.)
    const focused = document.activeElement
    const focusKey = focused?.dataset?.cibFocus
    const caret = focusKey ? [focused.selectionStart, focused.selectionEnd] : null
    modal.back.replaceChildren(section)
    if (focusKey) {
      const again = section.querySelector(`[data-cib-focus="${focusKey}"]`)
      again?.focus()
      if (caret) try { again.setSelectionRange(...caret) } catch {}
    }
  }

  function cachePane() {
    const pane = el('div', 'cib-pane')
    const top = el('div', 'cib-top')
    const form = el('form', 'cib-search')
    const field = el('label', 'cib-field')
    field.append(icon('search', 16, 'cib-field-icon'))
    const input = el('input')
    input.type = 'search'
    input.autocomplete = 'off'
    input.placeholder = 'Search tags, related phrases, or approximate spelling'
    input.setAttribute('aria-label', 'Search cached images')
    input.dataset.cibFocus = 'query'
    input.value = s.query
    input.addEventListener('input', () => { s.query = input.value; submit.disabled = s.searchLoading || !s.query.trim() })
    field.append(input)
    const submit = el('button', 'cib-primary', 'Search')
    submit.type = 'submit'
    submit.disabled = s.searchLoading || !s.query.trim()
    form.append(field, submit)
    form.addEventListener('submit', event => { event.preventDefault(); void search() })
    top.append(form)
    if (s.matchingTags.length && !s.searchLoading) {
      const tags = el('div', 'cib-tags')
      tags.setAttribute('aria-label', 'Similar image tags')
      tags.append(el('span', 'cib-tags-title', 'Matching tags'))
      for (const match of s.matchingTags) {
        const on = s.query.trim().toLowerCase() === String(match.tag).toLowerCase()
        const tag = button(`cib-tag${on ? ' on' : ''}`, {
          title: `${tagMatchLabel(match.type)} match · ${match.count || 0} image${match.count === 1 ? '' : 's'}`,
          disabled: s.searchLoading,
          onClick: () => { s.query = String(match.tag || '').trim(); if (s.query) void search() }
        })
        tag.append(el('span', 'cib-tag-text', match.tag), el('span', 'cib-tag-type', tagMatchLabel(match.type)))
        tags.append(tag)
      }
      top.append(tags)
    }
    const filters = el('div', 'cib-filters')
    const kinds = el('div', 'cm-segment')
    for (const option of [{ id: 'all', label: 'All' }, { id: 'ai', label: 'AI' }, { id: 'non-ai', label: 'Stock & shared' }]) {
      kinds.append(button(s.kind === option.id ? 'on' : '', {
        text: option.label,
        onClick: () => { s.kind = option.id; if (option.id === 'non-ai') s.model = 'all'; selectFirstVisible(); render() }
      }))
    }
    filters.append(kinds)
    const models = modelOptions()
    if (s.model !== 'all' && !models.includes(s.model)) s.model = 'all'
    if (models.length) {
      const select = el('select', 'cib-select')
      const all = el('option', '', 'All image models')
      all.value = 'all'
      select.append(all, ...models.map(model => { const option = el('option', '', model); option.value = model; return option }))
      select.value = s.model
      select.addEventListener('change', () => { s.model = select.value; selectFirstVisible(); render() })
      filters.append(select)
    }
    const rows = filtered()
    if (s.hasSearched && !s.searchLoading) filters.append(el('span', 'cib-count', `${rows.length} result${rows.length === 1 ? '' : 's'}`))
    top.append(filters)
    if (infoError || s.searchError) top.append(el('p', 'cib-error', infoError || s.searchError))

    const results = el('div', 'cib-results')
    if (s.searchLoading) {
      const skeleton = el('div', 'cib-cards')
      for (let i = 0; i < 6; i++) skeleton.append(el('div', 'cib-skeleton'))
      results.append(skeleton)
    } else if (rows.length) {
      const cards = el('div', 'cib-cards')
      cards.setAttribute('role', 'radiogroup')
      cards.setAttribute('aria-label', 'Cached images')
      for (const candidate of rows) {
        const on = s.selectedId === candidate.id
        const item = el('div', `cib-card${on ? ' on' : ''}`)
        item.setAttribute('role', 'radio')
        item.setAttribute('aria-checked', String(on))
        item.tabIndex = 0
        const pick = () => { s.selectedId = candidate.id; render() }
        item.addEventListener('click', pick)
        item.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pick() } })
        const preview = el('div', 'cib-preview')
        if (!candidate.previewFailed) {
          const img = el('img')
          img.src = candidate.previewUrl
          img.alt = `Cached image for ${candidate.tag}`
          img.loading = 'lazy'
          img.addEventListener('error', () => { candidate.previewFailed = true; preview.replaceChildren(missing()) }, { once: true })
          preview.append(img)
        } else preview.append(missing())
        if (candidate.active) preview.append(el('span', 'cib-current', 'Current'))
        if (on) { const check = el('span', 'cib-check'); check.append(icon('check', 16)); preview.append(check) }
        const text = el('div', 'cib-card-text')
        const tag = el('p', 'cib-card-tag')
        tag.append(el('span', 'cib-card-tag-text', candidate.tag))
        if (candidate.matchType && candidate.matchType !== 'exact') tag.append(el('span', 'cib-card-match', tagMatchLabel(candidate.matchType)))
        const summary = el('p', 'cib-card-source', sourceSummary(candidate))
        summary.title = sourceSummary(candidate)
        text.append(tag, summary)
        const credit = creditBlock(candidate.source, 'cib-card-credit')
        if (credit) text.append(credit)
        if (formatDate(candidate.createdAt)) text.append(el('p', 'cib-card-date', `Saved ${formatDate(candidate.createdAt)}`))
        item.append(preview, text)
        cards.append(item)
      }
      results.append(cards)
    } else if (s.hasSearched) {
      const empty = el('div', 'cib-empty')
      empty.append(icon('photo', 40, 'cib-empty-icon'), el('p', 'cib-empty-title', 'No cached images found'), el('p', 'cib-empty-text', 'Try a broader concept, find another stock image, or generate a new one.'))
      results.append(empty)
    }
    const footer = el('footer', 'cib-foot')
    const actions = el('div', 'cib-actions')
    const chosen = selectedCandidate()
    actions.append(
      button('cib-secondary', { icon: 'refresh', text: 'Find another', disabled: busy, onClick: () => { if (!busy) void apply({ mode: 'library' }) } }),
      button('cib-primary', {
        text: busy ? 'Applying…' : chosen?.active ? 'Already selected' : 'Use image',
        disabled: !chosen || chosen.active || busy,
        onClick: () => { if (chosen && !busy) void apply({ mode: 'cache', imageCacheId: chosen.id }) }
      })
    )
    footer.append(el('p', '', 'Cache and stock options use no AI credit.'), actions)
    pane.append(top, results, footer)
    return pane
  }

  function generatePane() {
    const pane = el('div', 'cib-pane')
    const top = el('div', 'cib-top')
    const promptLabel = el('label', 'cib-block')
    promptLabel.append(el('span', 'cib-label', 'Generate an image for'))
    const prompt = el('input', 'cib-input')
    prompt.type = 'text'
    prompt.autocomplete = 'off'
    prompt.maxLength = IMAGE_PROMPT_MAX_LENGTH
    prompt.placeholder = 'Enter a word, phrase, or short visual description'
    prompt.dataset.cibFocus = 'prompt'
    prompt.value = s.prompt
    prompt.addEventListener('input', () => { s.prompt = prompt.value; generate.disabled = !generatorRow() || !normalizeImagePrompt(s.prompt) || busy })
    promptLabel.append(prompt, el('span', 'cib-hint', 'Defaults to the words currently used for this card. Change them to guide the new image.'))
    const filterLabel = el('label', 'cib-block')
    filterLabel.append(el('span', 'cib-label small', 'Filter generators'))
    const field = el('span', 'cib-field')
    field.append(icon('search', 16, 'cib-field-icon'))
    const filter = el('input')
    filter.type = 'search'
    filter.autocomplete = 'off'
    filter.placeholder = 'Search model, key, or provider'
    filter.dataset.cibFocus = 'generators'
    filter.value = s.generatorQuery
    filter.addEventListener('input', () => { s.generatorQuery = filter.value; render() })
    field.append(filter)
    filterLabel.append(field)
    top.append(promptLabel, filterLabel)
    if (infoError) top.append(el('p', 'cib-error', infoError))

    const results = el('div', 'cib-results')
    const needle = s.generatorQuery.trim().toLowerCase()
    const sources = (info?.sources || []).filter(source => !needle || `${source.keyName} ${source.provider} ${source.modelLabel} ${source.model}`.toLowerCase().includes(needle))
    const groups = new Map()
    for (const source of sources) {
      const id = source.keyId || 'included'
      if (!groups.has(id)) groups.set(id, { name: source.keyName || 'Included Usage', provider: source.provider || 'kelma', sources: [] })
      groups.get(id).sources.push(source)
    }
    if (groups.size) {
      const list = el('div', 'cib-generators')
      for (const group of groups.values()) {
        const block = el('section')
        const head = el('div', 'cib-gen-head')
        head.append(el('p', '', group.name), el('span', '', providerLabel(group.provider)))
        const rows = el('div', 'cib-gen-rows')
        for (const source of group.sources) {
          const on = s.generator === source.id
          const row = el('button', `cib-gen${on ? ' on' : ''}`)
          row.type = 'button'
          const radio = el('span', 'cib-gen-radio')
          if (on) radio.append(icon('check', 14))
          const text = el('span', 'cib-gen-text')
          text.append(el('span', 'cib-gen-name', source.modelLabel || source.model || source.label), el('span', 'cib-gen-model', source.model))
          row.append(radio, text)
          if (source.selectedDefault) row.append(el('span', 'cib-gen-current', 'Current'))
          row.addEventListener('click', () => { s.generator = source.id; render() })
          rows.append(row)
        }
        block.append(head, rows)
        list.append(block)
      }
      results.append(list)
    } else results.append(el('p', 'cib-none', 'No generators match that search.'))
    const footer = el('footer', 'cib-foot')
    const generate = button('cib-primary', {
      text: busy ? 'Generating…' : 'Generate image',
      disabled: !generatorRow() || !normalizeImagePrompt(s.prompt) || busy,
      onClick: () => {
        const imagePrompt = normalizeImagePrompt(s.prompt)
        if (generatorRow() && imagePrompt && !busy) void apply({ mode: 'generate', imageSource: generatorRow().id, imagePrompt })
      }
    })
    footer.append(el('p', '', 'Included generators use monthly AI credit based on provider cost. Personal keys are billed by their provider.'), generate)
    pane.append(top, results, footer)
    return pane
  }

  function missing() {
    const box = el('div', 'cib-missing')
    box.append(icon('photo', 40))
    return box
  }

  return { show, close }
}
