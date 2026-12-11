import { STATE_LABELS, cleanSelection, textParts, wordKey } from '../lib/words.js'

const $ = id => document.getElementById(id)
// Languages not written in Latin letters: the inspector romanizes their words.
const NON_LATIN = /^(arabic|chinese|japanese|korean|russian|ukrainian|greek|classical|hebrew|hindi|bengali|thai|urdu|persian|tamil|telugu|marathi|cantonese)/i

// The word inspector: a word or phrase from the video or the transcript, its
// meaning and learning state, and Make card.
export function createInspector({ words, study, kelma, sceneAvailable, onStates, onMakeCard }) {
  let current = null // { text, context, cueIndex }
  let sequence = 0
  let audio = null

  const error = message => {
    $('inspector-error').textContent = message
    $('inspector-error').hidden = !message
  }

  function renderStates() {
    const state = current ? words().list.stateOf(current.text) : null
    for (const button of document.querySelectorAll('.states button')) {
      const value = button.dataset.state || null
      button.setAttribute('aria-pressed', String(value !== null && value === state))
      if (value) button.title = `Set to ${STATE_LABELS[value]}`
    }
  }

  function renderLine() {
    const quote = $('inspector-line')
    quote.replaceChildren()
    quote.hidden = !current?.context || current.context === current.text
    if (quote.hidden) return
    const wanted = new Set(wordKey(current.text).split(' '))
    for (const part of textParts(current.context)) {
      if (part.word && wanted.has(wordKey(part.text))) {
        const mark = document.createElement('mark')
        mark.textContent = part.text
        quote.append(mark)
      } else {
        quote.append(part.text)
      }
    }
  }

  function renderSuggestions(list, note = '') {
    const chips = $('inspector-suggestions')
    chips.replaceChildren()
    const meaning = $('inspector-meaning').value.trim()
    for (const text of list) {
      const chip = document.createElement('button')
      chip.type = 'button'
      chip.textContent = text
      chip.setAttribute('aria-pressed', String(text === meaning))
      chip.addEventListener('click', () => { $('inspector-meaning').value = text; void saveMeaning() })
      chips.append(chip)
    }
    if (note) {
      const span = document.createElement('span')
      span.className = 'chips-note'
      span.textContent = note
      chips.append(span)
    }
  }

  async function saveMeaning() {
    if (!current) return
    const value = $('inspector-meaning').value.trim()
    const head = words().list.headOf(current.text)
    if ((words().list.entry(head)?.meaning || '') === value) return
    const label = $('inspector-meaning-status')
    label.textContent = 'Saving…'
    try {
      await words().setMeaning(current.text, value)
      label.textContent = value ? 'Meaning saved.' : 'Meaning removed.'
      for (const chip of $('inspector-suggestions').querySelectorAll('button')) chip.setAttribute('aria-pressed', String(chip.textContent === value))
    } catch (err) {
      label.textContent = ''
      error(err.message || 'Could not save the meaning.')
    }
  }

  async function speak() {
    const api = kelma()
    if (!api || !current) return
    const button = $('inspector-speak')
    if (button.getAttribute('aria-busy') === 'true') return
    button.setAttribute('aria-busy', 'true')
    try {
      const { from, deck } = study()
      const blob = await api.pronunciation({ text: current.text, from, deck, context: current.context })
      audio?.pause()
      if (audio?.src) URL.revokeObjectURL(audio.src)
      audio = new Audio(URL.createObjectURL(blob))
      await audio.play()
    } catch {
      error('Pronunciation isn’t available right now.')
    } finally {
      button.removeAttribute('aria-busy')
    }
  }

  async function open({ text, context = '', cueIndex = -1 }) {
    const word = cleanSelection(text)
    if (!word) return
    const ticket = ++sequence
    current = { text: word, context: String(context || ''), cueIndex }
    error('')
    $('inspector-empty').hidden = true
    $('inspector').hidden = false
    $('inspector-word').value = word
    $('inspector-meaning').value = words().list.entry(words().list.headOf(word))?.meaning || ''
    $('inspector-meaning-status').textContent = ''
    $('inspector-status').textContent = ''
    $('scene-option').hidden = !sceneAvailable(cueIndex)
    $('inspector-speak').hidden = !kelma()
    $('make-card').disabled = false
    renderStates()
    renderLine()

    const api = kelma()
    const { from, to, videoSettings } = study()
    const romanized = $('inspector-romanized')
    romanized.hidden = true
    if (api && NON_LATIN.test(from)) {
      api.transliterate(word, from).then(value => {
        if (ticket !== sequence || !value) return
        romanized.textContent = value
        romanized.hidden = false
      }, () => {})
    }
    if (api && videoSettings?.autoPlayPronunciation !== false) void speak()

    if (!from || !to) {
      renderSuggestions([], 'Choose the languages above to see meanings.')
      return
    }
    renderSuggestions([], 'Looking up…')
    try {
      const list = await words().suggestions(word, current.context)
      if (ticket !== sequence) return
      renderSuggestions(list, list.length ? '' : (api ? 'No suggestions.' : 'Unlock your OpenRouter key and choose a model in Settings for suggestions.'))
    } catch (err) {
      if (ticket === sequence) renderSuggestions([], err.message || 'Suggestions aren’t available right now.')
    }
  }

  $('inspector-word').addEventListener('change', () => {
    const value = cleanSelection($('inspector-word').value)
    if (value && current && value !== current.text) void open({ ...current, text: value })
  })
  $('inspector-meaning').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); void saveMeaning() } })
  $('inspector-meaning').addEventListener('change', () => void saveMeaning())
  $('inspector-speak').addEventListener('click', () => void speak())
  for (const button of document.querySelectorAll('.states button')) {
    button.addEventListener('click', async () => {
      if (!current) return
      const next = button.dataset.state || null
      if (next === words().list.stateOf(current.text)) return
      error('')
      try {
        const done = words().setState(current.text, next)
        renderStates()
        onStates()
        await done
        renderStates()
        onStates()
      } catch (err) {
        error(err.message || 'Could not change the learning state.')
        await words().load().catch(() => {})
        renderStates()
        onStates()
      }
    })
  }
  $('make-card').addEventListener('click', () => {
    if (!current) return
    void onMakeCard({
      ...current,
      text: cleanSelection($('inspector-word').value) || current.text,
      meaning: $('inspector-meaning').value.trim() || $('inspector-suggestions').querySelector('button')?.textContent || '',
      useScene: !$('scene-option').hidden && $('use-scene').checked
    })
  })

  return {
    open,
    refresh() { if (current) { renderStates(); $('inspector-meaning').value = words().list.entry(words().list.headOf(current.text))?.meaning || '' } },
    clear() {
      sequence++
      current = null
      audio?.pause()
      $('inspector').hidden = true
      $('inspector-empty').hidden = false
    },
    status: text => { $('inspector-status').textContent = text },
    error
  }
}
