// kelma.tech's CardDialectControls, under the Card Maker's word: the card's
// source dialect (DialectSelect: "Standard (no dialect)" or one of the
// language's dialects), "Study the … form directly", and then the pronunciation
// guide (written for the word, editable) with its pronunciation. Locked: the
// video's dialect, only its pronunciation guide.
import { dialectsOf } from '../lib/languages.js'
import { button, debounced, el, icon } from './card-dom.js'
import { createPronunciationButton } from './pronunciation-button.js'

const STANDARD = 'Standard (no dialect)'

// DialectSelect: a combobox (type to filter, or open the list).
function createDialectSelect({ onChange }) {
  let options = []
  let value = ''
  let open = false
  let active = -1
  let query = ''
  const root = el('div', 'cm-combo')
  const input = el('input', 'cm-combo-input')
  input.type = 'text'
  input.autocomplete = 'off'
  input.setAttribute('aria-label', 'Source dialect')
  input.setAttribute('role', 'combobox')
  input.setAttribute('aria-expanded', 'false')
  const toggle = button('cm-combo-button', { label: 'Open dialect list', icon: 'updown', size: 16 })
  const list = el('ul', 'cm-combo-list')
  list.setAttribute('role', 'listbox')
  list.hidden = true
  root.append(input, toggle, list)

  const choices = () => [{ value: '', label: STANDARD }, ...options.map(dialect => ({ value: dialect, label: dialect }))]
  const filtered = () => {
    const search = query.trim().toLowerCase()
    return search ? choices().filter(choice => choice.label.toLowerCase().includes(search)) : choices()
  }
  function show(next) {
    open = next
    input.setAttribute('aria-expanded', String(open))
    if (!open) { query = ''; input.value = value || STANDARD; active = -1 }
    renderList()
  }
  function choose(next) {
    const changed = next !== value
    value = next
    show(false)
    if (changed) onChange(value)
  }
  function renderList() {
    list.hidden = !open
    if (!open) return
    list.replaceChildren()
    const rows = filtered()
    if (!rows.length) { list.append(el('li', 'cm-combo-empty', 'No matching dialect')); return }
    rows.forEach((choice, i) => {
      const item = el('li', `cm-combo-option${i === active ? ' active' : ''}`)
      item.setAttribute('role', 'option')
      item.setAttribute('aria-selected', String(choice.value === value))
      item.append(el('span', '', choice.label))
      if (choice.value === value) item.append(icon('accept', 16, 'cm-combo-check'))
      item.addEventListener('pointerdown', event => { event.preventDefault(); choose(choice.value) })
      item.addEventListener('pointerenter', () => { active = i; renderList() })
      list.append(item)
    })
  }
  input.addEventListener('input', () => { query = input.value; active = 0; open = true; input.setAttribute('aria-expanded', 'true'); renderList() })
  input.addEventListener('focus', () => input.select())
  input.addEventListener('blur', () => show(false))
  input.addEventListener('keydown', event => {
    const rows = filtered()
    if (event.key === 'ArrowDown') { event.preventDefault(); if (!open) show(true); active = Math.min(rows.length - 1, active + 1); renderList() }
    else if (event.key === 'ArrowUp') { event.preventDefault(); active = Math.max(0, active - 1); renderList() }
    else if (event.key === 'Enter' && open) { event.preventDefault(); if (rows[active]) choose(rows[active].value) }
    else if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); show(false) }
  })
  toggle.addEventListener('pointerdown', event => event.preventDefault())
  toggle.addEventListener('click', () => { if (!open) input.focus(); show(!open) })

  return {
    el: root,
    set(nextOptions, nextValue) {
      options = nextOptions
      value = nextValue
      if (!open) input.value = value || STANDARD
      renderList()
    }
  }
}

/**
 * kelma(): Kelma's API or null; guide(request): the pronunciation guide when
 * there's no Kelma account (the learner's OpenRouter key), or null.
 * update({ language, text, deck, locked, dialect, mode }) follows the prompt;
 * state() is what the card is made with: { dialect, mode, guide }.
 */
export function createDialectControls({ kelma, guide: localGuide = null, localVoice = null }) {
  const cache = new Map()
  const view = { language: '', text: '', deck: '', locked: false, lockedDialect: '', lockedMode: false }
  const card = { dialect: '', mode: false }
  let guide = ''
  let loading = false
  let error = ''
  let key = ''
  let sequence = 0
  const dialect = () => (view.locked ? view.lockedDialect : card.dialect)
  const mode = () => (view.locked ? view.lockedMode : card.mode)

  const root = el('div', 'cm-dialect')
  const title = el('label', 'cm-dialect-title', 'This card’s source dialect')
  const select = createDialectSelect({ onChange: value => { card.dialect = value; if (!value) card.mode = false; sync() } })
  const modeRow = el('label', 'cm-dialect-mode')
  const modeBox = el('input')
  modeBox.type = 'checkbox'
  const modeText = el('span')
  modeRow.append(modeBox, modeText)
  modeBox.addEventListener('change', () => { card.mode = modeBox.checked; sync() })
  const guideBox = el('div', 'cm-guide')
  const guideLabel = el('label', 'cm-guide-label')
  const guideRow = el('div', 'cm-guide-row')
  const guideInput = el('input', 'cm-guide-input')
  guideInput.maxLength = 160
  guideInput.placeholder = 'Dialect phonetic guide…'
  guideInput.addEventListener('input', () => { guide = guideInput.value; pronunciation.refresh() })
  const guideError = el('p', 'cm-guide-error')
  const pronunciation = createPronunciationButton({
    kelma,
    localVoice,
    props: () => ({ text: view.text, language: view.language, dialect: dialect(), pronunciationGuide: guide, deck: view.deck })
  })
  guideRow.append(guideInput, pronunciation.el)
  guideBox.append(guideLabel, guideRow, guideError)
  const note = el('p', 'cm-dialect-note', 'Saved on the generated card, not on the deck.')
  root.append(title, select.el, modeRow, guideBox, note)

  // usePronunciationGuide: written for the word once the dialect is studied directly.
  const fetchGuide = debounced(async requestKey => {
    if (!requestKey || cache.has(requestKey)) return
    const mine = ++sequence
    const [deck, from, selectedDialect, text] = requestKey.split('\u0000')
    loading = true
    sync(false)
    try {
      const api = kelma()
      const value = api
        ? await api.pronunciationGuide({ text, from, dialect: selectedDialect, context: '', deck })
        : await localGuide?.({ text, from, dialect: selectedDialect })
      const clean = String(value || '').trim()
      if (clean) cache.set(requestKey, clean)
      if (mine === sequence && key === requestKey) { guide = clean; guideInput.value = guide; pronunciation.refresh() }
    } catch {
      if (mine === sequence && key === requestKey) error = 'Could not generate pronunciation guide.'
    } finally {
      if (mine === sequence) { loading = false; sync(false) }
    }
  }, 350, 1200)

  function sync(watchKey = true) {
    const options = dialectsOf(view.language)
    // (A dialect the language doesn't have is dropped; no dialect, no dialect mode.)
    if (card.dialect && !options.includes(card.dialect)) card.dialect = ''
    if (!card.dialect) card.mode = false
    const canGuide = Boolean(kelma() || localGuide)
    if (watchKey) {
      const values = [view.deck, view.language, dialect(), view.text].map(value => String(value || '').trim())
      const next = mode() && canGuide && values[1] && values[2] && values[3] ? values.join('\u0000') : ''
      if (next !== key) {
        sequence++
        loading = false
        error = ''
        key = next
        guide = next ? String(cache.get(next) || '') : ''
        guideInput.value = guide
        if (next) fetchGuide(next)
      }
    }
    root.hidden = !options.length || (view.locked && !view.text.trim())
    root.classList.toggle('locked', view.locked)
    title.hidden = view.locked
    select.el.hidden = view.locked
    select.set(options, card.dialect)
    modeRow.hidden = view.locked || !card.dialect
    modeBox.checked = card.mode
    modeText.replaceChildren('Study the ', el('strong', '', card.dialect), ' form directly and show the standard form underneath.')
    guideBox.hidden = !mode()
    guideLabel.replaceChildren(view.locked ? `${dialect()} pronunciation` : 'Pronunciation guide')
    if (loading) guideLabel.append(el('span', 'cm-guide-loading', ' · generating…'))
    guideError.textContent = error
    guideError.hidden = !error
    note.hidden = view.locked
    pronunciation.refresh()
  }

  return {
    el: root,
    update({ language = '', text = '', deck = '', locked = false, dialect: lockedDialect = '', mode: lockedMode = false }) {
      Object.assign(view, { language, text, deck, locked, lockedDialect, lockedMode })
      sync()
    },
    /** The card's dialect, as kelma.tech's prompt makes the card. */
    state: () => ({ dialect: dialect(), mode: mode(), guide })
  }
}
