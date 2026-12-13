import { languageCode } from '../lib/languages.js'
import { STATE_LABELS, cleanSelection, textParts, unspacedLanguage, wordKey } from '../lib/words.js'

const $ = id => document.getElementById(id)
// The explanation is in the learner's own language: it reads in that direction.
const RIGHT_TO_LEFT = new Set(['ar', 'he', 'fa', 'ur', 'ps', 'yi', 'dv', 'ckb', 'ug'])

// The word inspector: a word or phrase from the video or the transcript, its
// meaning and learning state, and Make card.
export function createInspector({ words, study, kelma, sceneAvailable, romanOf, wantRoman, onStates, onMakeCard, onLinkCard = null, onChange = () => {}, dialect = () => ({ name: '', mode: false }), onGrammarSetting = () => {}, lookup, localVoice, localDialectWord = null, voice = null }) {
  let current = null // { text, context, cueIndex }
  let extras = { dialectWord: '', grammar: '' } // the word's dialect (or standard) form and grammar, for its card
  let sequence = 0
  let audio = null

  // What the inspector shows, for the one inside the page in fullscreen.
  function snapshot() {
    if (!current) return null
    return {
      text: current.text,
      romanized: $('inspector-romanized').hidden ? '' : $('inspector-romanized').textContent,
      dialect: $('inspector-dialect').hidden ? '' : `${$('dialect-label').textContent}: ${$('dialect-word').textContent}`,
      meaning: $('inspector-meaning').value.trim(),
      suggestions: [...$('inspector-suggestions').querySelectorAll('button')].map(chip => chip.textContent),
      note: $('inspector-suggestions').querySelector('.hint')?.textContent || '',
      state: words().list.stateOf(current.text) || '',
      speak: !$('inspector-speak').hidden,
      status: $('inspector-status').textContent,
      error: $('inspector-error').hidden ? '' : $('inspector-error').textContent
    }
  }
  let changeQueued = false
  const changed = () => {
    if (changeQueued) return
    changeQueued = true
    queueMicrotask(() => { changeQueued = false; onChange(snapshot()) })
  }

  const error = message => {
    $('inspector-error').textContent = message
    $('inspector-error').hidden = !message
    changed()
  }

  function renderStates() {
    const state = current ? words().list.stateOf(current.text) : null
    for (const button of document.querySelectorAll('.states button')) {
      button.setAttribute('aria-checked', String(button.dataset.state === state))
      button.tabIndex = button.dataset.state === (state || 'new') ? 0 : -1
      button.title = STATE_LABELS[button.dataset.state]
    }
    $('state-clear').hidden = !state
    renderFormOf()
    changed()
  }

  // A form of another word, as kelma.tech says it ("Form of haus (plural)"): its
  // headword (tapped, it shows here) and which form it is; a phrase's word, its phrase.
  const PLAIN_DESCRIPTIONS = new Set(['linked form', 'linked to anki card', 'phrase'])
  function renderFormOf() {
    const line = $('inspector-form-of')
    const key = current ? wordKey(current.text) : ''
    const entry = key ? words().list.entry(key) : null
    const root = entry?.formOf && entry.formOf !== key ? entry.formOf : ''
    line.replaceChildren()
    line.hidden = !root
    if (!root) return
    const head = document.createElement('button')
    head.type = 'button'
    head.className = 'link'
    head.dir = 'auto'
    head.textContent = root
    head.addEventListener('click', () => void open({ ...current, text: root }))
    line.append(root.includes(' ') ? 'Part of ' : 'Form of ', head)
    const description = String(entry.description || '').trim()
    if (description && !PLAIN_DESCRIPTIONS.has(description.toLowerCase())) line.append(` (${description})`)
  }

  function renderLine() {
    const quote = $('inspector-line')
    quote.replaceChildren()
    quote.hidden = !current?.context || current.context === current.text
    if (quote.hidden) return
    const language = languageCode(study().from)
    // Without spaces (Japanese, Chinese…): the selection itself, where it is in the line.
    if (unspacedLanguage(language)) {
      const at = current.context.indexOf(current.text)
      if (at >= 0) {
        const mark = document.createElement('mark')
        mark.textContent = current.text
        quote.append(current.context.slice(0, at), mark, current.context.slice(at + current.text.length))
        return
      }
    }
    const wanted = new Set(wordKey(current.text).split(' '))
    for (const part of textParts(current.context, language)) {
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
      span.className = 'hint'
      span.textContent = note
      chips.append(span)
    }
    changed()
  }

  // The dictionary's entries (Yomitan, Wiktionary) or the learner's prompt's answer.
  // A gloss tapped becomes the meaning.
  function renderDictionary(found = {}) {
    const box = $('dictionary-entries')
    box.replaceChildren()
    const entries = Array.isArray(found.entries) ? found.entries : []
    for (const entry of entries) {
      const item = document.createElement('article')
      item.className = 'entry'
      const head = document.createElement('p')
      head.className = 'entry-head'
      const term = document.createElement('strong')
      term.textContent = entry.term
      term.dir = 'auto'
      head.append(term)
      if (entry.reading) {
        const reading = document.createElement('span')
        reading.className = 'reading'
        reading.textContent = entry.reading
        head.append(reading)
      }
      if (entry.pitch?.length) {
        const pitch = document.createElement('span')
        pitch.className = 'tag'
        pitch.title = 'Pitch accent (the mora after which it falls; 0: flat)'
        pitch.textContent = `[${entry.pitch.join(', ')}]`
        head.append(pitch)
      }
      if (entry.frequency) {
        const rank = document.createElement('span')
        rank.className = 'tag'
        rank.title = 'Frequency rank (lower is more common)'
        rank.textContent = `#${entry.frequency.toLocaleString()}`
        head.append(rank)
      }
      item.append(head)
      for (const sense of entry.senses || []) {
        if (sense.dictionary) {
          const name = document.createElement('p')
          name.className = 'entry-dictionary'
          name.textContent = sense.dictionary
          item.append(name)
        }
        const list = document.createElement('ol')
        for (const gloss of sense.glosses || []) {
          const li = document.createElement('li')
          const pick = document.createElement('button')
          pick.type = 'button'
          pick.className = 'gloss'
          pick.dir = 'auto'
          pick.textContent = gloss.replace(/^•\s*/, '')
          pick.title = 'Use as the meaning'
          pick.addEventListener('click', () => { $('inspector-meaning').value = pick.textContent.slice(0, 500); void saveMeaning() })
          li.append(pick)
          list.append(li)
        }
        item.append(list)
      }
      box.append(item)
    }
    $('dictionary-text').textContent = found.text || ''
    $('dictionary-text').hidden = !found.text
    const source = $('dictionary-source')
    source.replaceChildren()
    if (found.link) {
      const link = document.createElement('a')
      link.href = found.link
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      link.textContent = found.source || 'Source'
      source.append(link)
    } else source.textContent = found.source || ''
    $('dictionary').hidden = !entries.length && !found.text
    changed()
  }

  // How the word sounds in Latin letters (words in another script).
  function renderRoman() {
    const value = current ? romanOf(current.text) : ''
    $('inspector-romanized').textContent = value
    $('inspector-romanized').hidden = !value
    changed()
  }

  // ---- Kelma accounts: the word's dialect form (or, in dialect mode, its
  // standard form) and a grammar explanation (when the learner wants them).
  async function loadDialect(ticket) {
    const api = kelma()
    const { name, mode } = dialect()
    const row = $('inspector-dialect')
    row.hidden = true
    extras.dialectWord = ''
    if ((!api && !localDialectWord) || !name || !current) return
    const { from, deck } = study()
    const text = current.text
    try {
      // Kelma's, or (no Kelma account) Kelma's prompts on the learner's OpenRouter key.
      const value = api
        ? await api.dialectWord({ text, from, dialect: name, deck, toStandard: mode })
        : await localDialectWord({ text, from, dialect: name, toStandard: mode })
      if (ticket !== sequence || !value) return
      extras.dialectWord = value
      $('dialect-speak').hidden = mode || (!api && !voice?.available())
      $('dialect-label').textContent = mode ? `Standard ${from}` : name
      $('dialect-word').textContent = value
      row.classList.toggle('differs', wordKey(value) !== wordKey(text))
      row.hidden = false
      changed()
    } catch { /* none this time */ }
  }

  let grammarTicket = -1 // the word whose explanation is loading or shown
  async function loadGrammar(ticket) {
    const api = kelma()
    const box = $('grammar')
    box.hidden = !api
    if (!api || !current || !box.open || grammarTicket === ticket) return
    grammarTicket = ticket
    const { from, to } = study()
    const { name, mode } = dialect()
    $('grammar-text').dir = RIGHT_TO_LEFT.has(languageCode(to)) ? 'rtl' : 'ltr'
    $('grammar-text').textContent = 'Explaining…'
    try {
      const tip = await api.grammarTip({ text: current.text, from, to, dialect: mode ? name : '' })
      if (ticket !== sequence) return
      extras.grammar = tip
      $('grammar-text').textContent = tip || 'No explanation for this one.'
    } catch (err) {
      if (ticket === sequence) $('grammar-text').textContent = err.message || 'The explanation isn’t available right now.'
    }
  }
  $('grammar').addEventListener('toggle', () => {
    // Open or closed is the learner's kelma.tech setting (Grammar tips): it stays so for the next words.
    const open = $('grammar').open
    if (open !== (study().videoSettings?.grammarTips === true)) onGrammarSetting(open)
    if (open) void loadGrammar(sequence)
  })

  async function saveMeaning() {
    if (!current) return
    const value = $('inspector-meaning').value.trim()
    const head = words().list.headOf(current.text)
    if ((words().list.entry(head)?.meaning || '') === value) return
    const label = $('inspector-meaning-status')
    label.textContent = 'Saving…'
    try {
      await words().setMeaning(current.text, value)
      label.textContent = value ? 'Saved' : 'Removed'
      setTimeout(() => { if (label.textContent !== 'Saving…') label.textContent = '' }, 2200)
      for (const chip of $('inspector-suggestions').querySelectorAll('button')) chip.setAttribute('aria-pressed', String(chip.textContent === value))
      changed()
    } catch (err) {
      label.textContent = ''
      error(err.message || 'Could not save the meaning.')
    }
  }

  // The word as Kelma says it: in the video's dialect when its subtitles are written
  // in it, with the word's pronunciation guide (written first: it shapes the voice).
  async function speak() {
    if (!current) return
    const { name, mode } = dialect()
    const spoken = mode ? name : ''
    await say($('inspector-speak'), current.text, spoken, guide => { extras.pronunciationGuide = guide })
  }
  // The word's dialect form (outside dialect mode), in that dialect.
  async function speakDialectWord() {
    if (!current || !extras.dialectWord) return
    await say($('dialect-speak'), extras.dialectWord, dialect().name)
  }
  async function say(button, text, spokenDialect, onGuide = () => {}) {
    if (button.getAttribute('aria-busy') === 'true') return
    button.setAttribute('aria-busy', 'true')
    const ticket = sequence
    try {
      const guide = spokenDialect && voice ? await voice.guide({ text, context: current.context, dialect: spokenDialect }).catch(() => '') : ''
      if (ticket !== sequence) return
      onGuide(guide)
      const blob = voice ? await voice.audio({ text, context: current.context, dialect: spokenDialect, guide }) : null
      if (ticket !== sequence) return
      // Neither Kelma's voice nor the learner's speech model: the browser's own voice.
      if (!blob) { localVoice.speak(text); return }
      audio?.pause()
      if (audio?.src) URL.revokeObjectURL(audio.src)
      audio = new Audio(URL.createObjectURL(blob))
      await audio.play()
    } catch (err) {
      error(err?.message && !/fetch|network/i.test(err.message) ? err.message : 'Pronunciation isn’t available right now.')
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
    $('inspector-speak').hidden = !kelma() && !voice?.available() && !localVoice.canSpeak()
    $('ask-assistant').hidden = !kelma()
    $('make-card').disabled = false
    // Kelma accounts: the word linked to a card they already have (kelma.tech's linker).
    $('link-card').hidden = !kelma() || !onLinkCard
    renderStates()
    renderLine()

    renderRoman()
    if (!romanOf(word)) wantRoman(word)
    extras = { dialectWord: '', grammar: '', pronunciationGuide: '' }
    $('grammar-text').textContent = ''
    $('grammar').hidden = !kelma()
    $('grammar').open = Boolean(kelma()) && study().videoSettings?.grammarTips === true
    void loadDialect(ticket)
    void loadGrammar(ticket)

    const api = kelma()
    const { from, to, videoSettings } = study()
    if (api && videoSettings?.autoPlayPronunciation !== false) void speak()
    // (Dialect mode: the guide is written now, for the voice and the card, as kelma.tech does.)
    else if (voice && dialect().mode && dialect().name) void voice.guide({ text: word, context: current.context, dialect: dialect().name }).then(guide => { if (ticket === sequence) extras.pronunciationGuide = guide }, () => {})

    if (!from || !to) {
      renderSuggestions([], 'Choose your languages at the top to see meanings.')
      return
    }
    renderSuggestions([], 'Finding meanings…')
    renderDictionary()
    try {
      const found = await lookup(word, current.context)
      if (ticket !== sequence) return
      renderSuggestions(found.chips || [], found.chips?.length ? '' : found.empty || '')
      renderDictionary(found)
      // The dictionary's reading (furigana), for the card's Reading field.
      extras.reading = found.entries?.[0]?.reading || ''
    } catch (err) {
      if (ticket === sequence) renderSuggestions([], err.message || 'Meanings aren’t available right now.')
    }
  }

  $('inspector-word').addEventListener('change', () => {
    const value = cleanSelection($('inspector-word').value)
    if (value && current && value !== current.text) void open({ ...current, text: value })
  })
  $('inspector-meaning').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); void saveMeaning() } })
  $('inspector-meaning').addEventListener('change', () => void saveMeaning())
  $('inspector-speak').addEventListener('click', () => void speak())
  $('dialect-speak').addEventListener('click', () => void speakDialectWord())
  async function setState(next) {
    if (!current || next === words().list.stateOf(current.text)) return
    error('')
    try {
      const done = words().setState(current.text, next)
      renderStates()
      onStates()
      await done
      renderStates()
      onStates()
    } catch (err) {
      error(err.message || 'The learning state couldn’t be changed.')
      await words().load().catch(() => {})
      renderStates()
      onStates()
    }
  }
  const stateButtons = [...document.querySelectorAll('.states button')]
  for (const button of stateButtons) {
    button.addEventListener('click', () => void setState(button.dataset.state))
    // Arrow keys move along the states, as in any radio group.
    button.addEventListener('keydown', event => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
      if (!step) return
      event.preventDefault()
      const next = stateButtons[(stateButtons.indexOf(button) + step + stateButtons.length) % stateButtons.length]
      next.focus()
      void setState(next.dataset.state)
    })
  }
  $('state-clear').addEventListener('click', () => void setState(null))
  $('make-card').addEventListener('click', () => {
    if (!current) return
    void onMakeCard({
      ...current,
      text: cleanSelection($('inspector-word').value) || current.text,
      meaning: $('inspector-meaning').value.trim() || $('inspector-suggestions').querySelector('button')?.textContent || '',
      useScene: !$('scene-option').hidden && $('use-scene').checked,
      ...extras
    })
  })

  $('link-card').addEventListener('click', () => {
    if (current && onLinkCard) onLinkCard(cleanSelection($('inspector-word').value) || current.text)
  })

  // The inspector inside the page (fullscreen) acts through these.
  function act(action, value) {
    if (!current) return
    if (action === 'state') void setState(value || null)
    else if (action === 'meaning' && typeof value === 'string') { $('inspector-meaning').value = value.slice(0, 500); void saveMeaning() }
    else if (action === 'speak') void speak()
    else if (action === 'make-card') $('make-card').click()
  }

  return {
    open,
    act,
    snapshot,
    refreshRoman: renderRoman,
    // The video's dialect changed: the word's dialect form follows.
    refreshExtras() { if (current) void loadDialect(sequence) },
    refresh() { if (current) { renderStates(); $('inspector-meaning').value = words().list.entry(words().list.headOf(current.text))?.meaning || '' } },
    clear() {
      sequence++
      current = null
      audio?.pause()
      $('inspector').hidden = true
      $('inspector-empty').hidden = false
      changed()
    },
    status: text => { $('inspector-status').textContent = text; changed() },
    error
  }
}
