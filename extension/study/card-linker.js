import {
  buildLinkDeckGroups, cardMatchesExactLine, createCardSearchEngine, indexCardSearchRows, languageForLinkDeck,
  loadCardSearchLineLimit, MAX_CARD_SEARCH_LINE_LIMIT, normalizeCardSearchLineLimit, prepareCardSearchRows, saveCardSearchLineLimit
} from '../lib/card-search.js'
import { normalizeState, wordKey } from '../lib/words.js'
import { button, el, icon } from './card-dom.js'

// The linker, as kelma.tech's (useCardLinker + LinkToCardModal), for Kelma accounts:
// a word linked to a card the learner already has. Their cards come from Kelma's
// mirror of their KelmaSync decks (synced on demand), are found with kelma.tech's
// fuzzy search over the first lines of each card, and the word takes the card's
// state at once; Kelma can link the word's forms to the same card too.
//   kelma(): Kelma's API; study(): { deck, decks, from, to, videoSettings };
//   words(): the learner's words ({ list, load }); onWords(): they changed;
//   notice(text): a message for the learner.
export function createCardLinker({ kelma, study, words, onWords = () => {}, notice = () => {} }) {
  const state = {
    open: false, inspectOnly: false, requestedCardId: '', word: '', decks: [], query: '',
    lineLimit: loadCardSearchLineLimit(), withForms: false, loading: false, cards: [], cardsKey: '',
    selected: null, warning: '', sync: null, syncDeck: ''
  }
  let syncTimer = 0
  let syncPromise = null
  let lastKnownCardId = ''
  const search = createCardSearchEngine()
  let dialog = null
  const nodes = {}

  const curDeck = () => String(study().deck || '').trim()
  const from = () => study().from || ''
  const deckOptions = () => study().videoSettings?.deckLanguageOptions || []
  const list = () => words().list
  const same = (a, b) => { const left = wordKey(a); const right = wordKey(b); return Boolean(left && right && left === right) }
  const linkedWords = card => (Array.isArray(card?.linkedWords) && card.linkedWords.length ? card.linkedWords : card?.linkedWord ? [card.linkedWord] : [])
  const realCard = id => { const value = String(id || '').trim(); return Boolean(value && value !== 'manual' && value !== 'upload') }
  const primaryDeck = () => state.decks[0] || curDeck() || ''

  // The word's entry, and its root's: where a card link is recorded.
  function knownEntries() {
    const key = wordKey(state.word)
    if (!key) return []
    const direct = list().entry(key)
    const rootKey = wordKey(direct?.formOf || '')
    const root = rootKey && rootKey !== key ? list().entry(rootKey) : null
    return [direct, root].filter(Boolean)
  }
  const knownCardId = () => String(knownEntries().find(entry => realCard(entry?.cardId))?.cardId || '').trim()
  const knownLinkedDeck = () => String(knownEntries().find(entry => realCard(entry?.cardId) && entry?.linkedDeck)?.linkedDeck || '').trim()
  const manuallySet = () => knownEntries().length > 0 && !knownCardId()
  const linkedCardMissing = () => Boolean(knownCardId() && !state.loading && state.cardsKey && !state.cards.some(card => String(card?.cardId || '') === knownCardId()))
  const exactMatch = card => cardMatchesExactLine(card, state.word, wordKey, state.lineLimit)
  function linkedToWord(card) {
    if (!card) return false
    const id = String(card.cardId || '').trim()
    if (knownCardId()) return id === knownCardId()
    return linkedWords(card).some(word => same(word, state.word))
  }
  function linkedCardForWord(cards = state.cards) {
    const id = knownCardId()
    if (id) return cards.find(card => String(card?.cardId || '') === id) || null
    return cards.find(card => linkedWords(card).some(word => same(word, state.word))) || null
  }
  function selectLinked(force = false) {
    const match = linkedCardForWord()
    if (!match) return false
    if (force || !state.selected || linkedToWord(state.selected)) state.selected = match
    return true
  }
  function selectFirstExact() {
    if (state.selected) return false
    const match = state.cards.find(exactMatch)
    if (!match) return false
    state.selected = match
    return true
  }
  function selectRequested() {
    const id = String(state.requestedCardId || '').trim()
    const match = id && state.cards.find(card => String(card?.cardId || '') === id)
    if (!match) return false
    state.selected = match
    return true
  }

  // The results: the word's own card first, then the one chosen, the cards whose
  // line is the word, then the search's (all the cards when nothing matches).
  function results() {
    const linked = linkedCardForWord()
    let base = search.search(state.query, { limit: 100 })
    for (const match of state.cards.filter(exactMatch).slice(0, 10).reverse()) base = [match, ...base.filter(card => card.cardId !== match.cardId)]
    if (state.selected) base = [state.selected, ...base.filter(card => card.cardId !== state.selected.cardId)]
    if (linked) base = [linked, ...base.filter(card => card.cardId !== linked.cardId)]
    return base
  }
  function shown(found) {
    if (found.length) return found
    if (state.query.trim() && state.cards.length) return state.cards.slice(0, 100)
    return found
  }

  // Words linked to the mirror's cards take the card's state.
  function rememberLinked(cards) {
    let changed = false
    for (const card of cards) {
      const cardId = String(card?.cardId || '').trim()
      if (!cardId) continue
      for (const word of linkedWords(card)) {
        const key = wordKey(word)
        if (!key) continue
        const existing = list().entry(key) || {}
        list().set(key, {
          cardId,
          formOf: existing.formOf || key,
          learnStatus: normalizeState(card?.state) || normalizeState(existing.learnStatus) || 'new',
          ankiState: String(card?.state || existing.ankiState || ''),
          ankiIvl: Number(card?.ivl || existing.ankiIvl || 0),
          linkedManually: true
        })
        changed = true
      }
    }
    if (changed) onWords()
  }

  async function loadMirror(deckList) {
    const decks = (Array.isArray(deckList) ? deckList : [deckList]).map(deck => String(deck || '').trim()).filter(Boolean)
    if (!decks.length) return { ok: false }
    try {
      const data = await kelma().deckLinkCards({ decks, language: from() })
      if (data?.ok) {
        state.cards = prepareCardSearchRows(data.cards, state.lineLimit)
        search.replace(state.cards)
        state.cardsKey = [...decks].sort().join('')
        state.warning = String(data.warning || '')
        rememberLinked(state.cards)
        if (!selectRequested() && !selectLinked()) selectFirstExact()
        render()
      }
      return data || { ok: false }
    } catch (err) {
      return { ok: false, error: err?.message }
    }
  }

  async function loadSelectedDecks() {
    const decks = state.decks.length ? state.decks : [curDeck()].filter(Boolean)
    if (!decks.length) return
    state.selected = null
    state.loading = true
    render()
    try {
      const result = await loadMirror(decks)
      if (!result?.ok) { notice(result?.error || 'Could not load cards.'); close(); return }
      if (result.warning) notice(result.warning)
      // The first time (or while one runs): the mirror is synced from KelmaSync.
      if (result.needsSync || result.syncing) void runSync(primaryDeck())
    } finally {
      state.loading = false
      render()
    }
  }

  function stopPolling() { clearTimeout(syncTimer); syncTimer = 0 }
  // A mirror sync of the deck, followed to the end; the cards are read again after.
  function runSync(deck) {
    if (syncPromise) {
      if (state.syncDeck && state.syncDeck !== deck) {
        notice(`Finish syncing ${state.syncDeck} before syncing another deck.`)
        return Promise.resolve(false)
      }
      return syncPromise
    }
    state.syncDeck = deck
    state.sync = { phase: 'reading', readCards: 0, chunks: 0, scanned: 0, written: 0 }
    render()
    syncPromise = (async () => {
      try {
        const data = await kelma().syncDeckLinkCards(deck)
        if (!data?.ok) { notice(data?.error || 'Could not sync this deck.'); return false }
        return await new Promise(resolve => {
          const tick = async () => {
            try {
              const job = await kelma().deckLinkSync(data.jobId)
              if (!job?.ok) { resolve(false); return }
              state.sync = { phase: job.phase, readCards: Number(job.readCards || 0), chunks: Number(job.chunks || 0), scanned: Number(job.scanned || 0), written: Number(job.written || 0) }
              render()
              if (job.done) {
                if (job.status === 'failed') notice(job.error || 'Sync failed.')
                if (job.limitReached) notice('Card mirror hit the 100 MB limit. Exclude decks under Decks on kelma.tech, then sync again.')
                const fresh = await loadMirror(state.decks.length ? state.decks : deck)
                resolve(Boolean(fresh?.ok) && job.status === 'complete')
                return
              }
            } catch { /* keep polling */ }
            syncTimer = setTimeout(tick, 900)
          }
          void tick()
        })
      } catch (err) {
        notice(err?.message || 'Could not sync this deck.')
        return false
      } finally {
        stopPolling()
        state.sync = null
        state.syncDeck = ''
        syncPromise = null
        render()
      }
    })()
    return syncPromise
  }

  function syncLabel() {
    const sync = state.sync
    if (!sync) return ''
    if (sync.phase === 'reading') {
      if (sync.readCards > 0) return `Reading your cards… ${sync.readCards.toLocaleString()} cards`
      if (sync.chunks > 0) return 'Reading your cards…'
      return 'Connecting to KelmaSync…'
    }
    return `Saving to your library… ${sync.written.toLocaleString()}${sync.scanned ? ` / ${sync.scanned.toLocaleString()}` : ''}`
  }
  const syncPct = () => (state.sync?.phase === 'saving' && state.sync.scanned > 0 ? Math.min(99, Math.round((state.sync.written / state.sync.scanned) * 100)) : null)

  /** Opens the linker for a word: { cardId } chooses that card; { inspectOnly } only shows its card. */
  async function open(rawWord, options = {}) {
    if (!kelma()) return
    const deck = curDeck()
    if (!deck) { notice('Select a deck first.'); return }
    if (!from()) { notice('Set the Learning language first.'); return }
    const word = String(rawWord || '').trim()
    if (!word) { notice('No word selected to link.'); return }
    state.word = word
    state.inspectOnly = options.inspectOnly === true
    state.requestedCardId = String(options.cardId || '').trim()
    if (!state.decks.length) state.decks = [deck]
    // The deck the word's card is in is searched too.
    const linkedDeck = knownLinkedDeck()
    const available = new Set([deck, ...(study().decks || [])].map(name => String(name || '').trim()))
    if (linkedDeck && available.has(linkedDeck) && !state.decks.includes(linkedDeck)) state.decks = [linkedDeck, ...state.decks]
    state.query = state.inspectOnly ? '' : word
    state.withForms = false
    state.selected = null
    state.warning = ''
    state.open = true
    lastKnownCardId = knownCardId()
    show()

    // These decks' cards are here already.
    const key = [...state.decks].sort().join('')
    if (state.cardsKey === key && state.cards.length) {
      const id = knownCardId()
      const cached = id ? state.cards.find(card => String(card?.cardId || '') === id) : null
      if (cached) { state.selected = cached; render(); return }
      if (!id) {
        if (!selectRequested() && !selectLinked(true)) selectFirstExact()
        render()
        return
      }
    }
    await loadSelectedDecks()
  }

  function close() {
    state.open = false
    state.inspectOnly = false
    state.requestedCardId = ''
    if (dialog?.open) dialog.close()
  }

  function toggleDeck(deck) {
    const set = new Set(state.decks)
    if (set.has(deck)) { if (set.size > 1) set.delete(deck) } else set.add(deck)
    state.decks = [...set]
    void loadSelectedDecks()
  }

  function setLineLimit(value) {
    const next = normalizeCardSearchLineLimit(value)
    if (next === state.lineLimit) return
    state.lineLimit = saveCardSearchLineLimit(next)
    indexCardSearchRows(state.cards, next)
    search.replace(state.cards)
    render()
  }

  function resync() {
    const deck = primaryDeck() || state.cardsKey
    if (!deck || state.sync) return
    void runSync(deck)
  }

  // The word takes the card's state at once; Kelma links it (and its forms, when
  // asked) and the words are read again; nothing is kept if Kelma refuses.
  function linkWord() {
    const card = state.selected
    const deck = String(card?.deck || primaryDeck() || curDeck() || '').trim()
    const word = state.word.trim()
    if (!deck || !word || !card) return
    const key = wordKey(word)
    const before = list().entry(key) ? { ...list().entry(key) } : null
    const beforeLinked = [...linkedWords(card)]
    const withForms = state.withForms
    const cardState = normalizeState(card.state) || 'new'
    list().set(key, {
      cardId: card.cardId, linkedDeck: deck, formOf: key, learnStatus: cardState, ankiState: card.state || cardState,
      ankiIvl: Number(card.ivl || 0), linkedManually: true, lastUpdated: new Date().toISOString()
    })
    card.linkedWords = [...new Set([...beforeLinked, word])]
    card.linkedWord = card.linkedWords[0] || word
    close()
    onWords()
    notice(withForms ? `Linked “${word}”. AI forms are being added in the background.` : `Linked “${word}” to the card.`)

    const rollback = () => {
      if (String(list().entry(key)?.cardId || '') === String(card.cardId)) {
        list().set(key, null)
        if (before) list().set(key, before)
      }
      card.linkedWords = beforeLinked
      card.linkedWord = beforeLinked[0] || ''
    }
    const reload = () => Promise.resolve(words().load()).then(() => onWords(), () => {})
    kelma().linkWordToCard({
      deck, language: from(), targetLanguage: study().to || '', word, cardId: card.cardId,
      cardState: card.state, cardIvl: card.ivl, withForms
    }).then(async data => {
      if (!data?.ok) throw new Error(data?.error || 'Could not link word to card.')
      await reload()
      // The forms (and the meaning) Kelma is writing, once they're there.
      if (data.formsPending || data.meaningPending) {
        setTimeout(reload, 4000)
        setTimeout(reload, 12000)
      }
    }).catch(err => {
      rollback()
      onWords()
      notice(err?.message || 'Could not link word to card.')
      void reload()
    })
  }

  // ---- The dialog ----
  function build() {
    dialog = el('dialog', 'sheet linker')
    dialog.id = 'linker'
    dialog.setAttribute('aria-labelledby', 'linker-title')
    dialog.addEventListener('close', () => { state.open = false; state.inspectOnly = false; state.requestedCardId = '' })
    dialog.addEventListener('click', event => { if (event.target === dialog) close() })

    const head = el('header', 'sheet-head')
    const titles = el('div')
    nodes.title = el('h2', '', '')
    nodes.title.id = 'linker-title'
    titles.append(nodes.title, el('p', 'fine', 'Your cards on KelmaSync'))
    nodes.resync = button('button quiet small linker-resync', { icon: 'refresh', size: 15, text: 'Resync', title: 'Resync this deck to pick up new or changed cards', onClick: resync })
    const closer = button('icon-button', { icon: 'close', size: 20, label: 'Close', onClick: close })
    head.append(titles, nodes.resync, closer)

    const body = el('div', 'sheet-body linker-body')
    const wordField = el('label', 'field')
    nodes.wordLabel = el('span', 'label', 'Word')
    nodes.word = el('input')
    nodes.word.type = 'text'
    nodes.word.id = 'linker-word'
    nodes.word.dir = 'auto'
    nodes.word.maxLength = 200
    nodes.word.spellcheck = false
    nodes.word.addEventListener('input', () => { state.word = nodes.word.value; render() })
    wordField.append(nodes.wordLabel, nodes.word)

    const decks = el('section', 'field')
    const decksHead = el('div', 'linker-label-row')
    nodes.deckSummary = el('span', 'fine')
    decksHead.append(el('span', 'label', 'Decks to search'), nodes.deckSummary)
    nodes.decks = el('div', 'linker-decks')
    decks.append(decksHead, nodes.decks)

    const find = el('section', 'field')
    const findHead = el('div', 'linker-label-row')
    nodes.count = el('span', 'fine linker-count')
    nodes.count.setAttribute('aria-live', 'polite')
    const findLabel = el('label', 'label', 'Find the card')
    findLabel.htmlFor = 'linker-query'
    findHead.append(findLabel, nodes.count)
    const lines = el('div', 'linker-lines')
    const linesText = el('div')
    nodes.linesNote = el('span', 'fine')
    linesText.append(el('strong', '', 'Card text searched'), nodes.linesNote)
    const stepper = el('div', 'stepper')
    nodes.fewer = button('', { text: '−', label: 'Search one fewer card-text line', onClick: () => setLineLimit(state.lineLimit - 1) })
    nodes.lineCount = el('output', '', '')
    nodes.lineCount.setAttribute('aria-live', 'polite')
    nodes.more = button('', { text: '+', label: 'Search one more card-text line', onClick: () => setLineLimit(state.lineLimit + 1) })
    stepper.append(nodes.fewer, nodes.lineCount, nodes.more)
    lines.append(linesText, stepper)
    const searchBox = el('div', 'linker-search')
    searchBox.append(icon('search', 16))
    nodes.query = el('input')
    nodes.query.type = 'search'
    nodes.query.id = 'linker-query'
    nodes.query.dir = 'auto'
    nodes.query.placeholder = 'Search card text, approximate spelling, or related forms…'
    nodes.query.addEventListener('input', () => { state.query = nodes.query.value; renderResults() })
    searchBox.append(nodes.query)
    nodes.warning = el('p', 'message warning')
    nodes.note = el('p', 'message')
    nodes.syncBar = el('div', 'linker-sync')
    nodes.results = el('div', 'linker-results')
    nodes.results.setAttribute('role', 'listbox')
    nodes.results.setAttribute('aria-label', 'Cards')
    find.append(findHead, lines, searchBox, el('p', 'fine', 'Fuzzy search includes spelling mistakes, inflections, accents, and reordered words.'), nodes.warning, nodes.note, nodes.syncBar, nodes.results)

    nodes.formsRow = el('label', 'switch-row')
    const formsText = el('span')
    formsText.append(el('strong', '', 'Also link AI-generated forms'), el('span', 'fine', 'Generate this word’s forms and link them to the same card.'))
    nodes.forms = el('input')
    nodes.forms.type = 'checkbox'
    nodes.forms.id = 'linker-forms'
    nodes.forms.setAttribute('role', 'switch')
    nodes.forms.addEventListener('change', () => { state.withForms = nodes.forms.checked })
    const formsIcon = el('span', 'row-icon')
    formsIcon.append(icon('sparkles', 18))
    nodes.formsRow.append(formsIcon, formsText, nodes.forms, el('span', 'switch'))
    body.append(wordField, decks, find, nodes.formsRow)

    const foot = el('footer', 'linker-foot')
    nodes.cancel = button('button secondary', { text: 'Cancel', onClick: close })
    nodes.link = button('button primary', { text: 'Link word', onClick: linkWord })
    nodes.link.id = 'linker-link'
    foot.append(nodes.cancel, nodes.link)
    dialog.append(head, body, foot)
    document.body.append(dialog)
  }

  function show() {
    if (!dialog) build()
    nodes.word.value = state.word
    nodes.query.value = state.query
    nodes.forms.checked = state.withForms
    render()
    if (!dialog.open) dialog.showModal()
    nodes.query.focus()
  }

  function render() {
    if (!dialog || !state.open) return
    nodes.title.textContent = state.inspectOnly ? 'Inspect the linked card' : 'Link to an existing card'
    nodes.wordLabel.textContent = state.inspectOnly ? 'Concept' : 'Word'
    nodes.word.readOnly = state.inspectOnly
    if (document.activeElement !== nodes.word && nodes.word.value !== state.word) nodes.word.value = state.word
    nodes.resync.disabled = Boolean(state.sync) || state.loading
    nodes.resync.classList.toggle('spinning', Boolean(state.sync))
    nodes.resync.lastChild.textContent = state.sync ? 'Syncing…' : 'Resync'

    // Decks: the language studied, unmarked, other languages.
    const n = state.decks.length
    const language = n <= 1 ? languageForLinkDeck(state.decks[0], deckOptions()) : ''
    nodes.deckSummary.textContent = n > 1 ? `${n} decks selected` : language || (from() ? `Using ${from()}` : 'Unmarked')
    nodes.decks.replaceChildren(...buildLinkDeckGroups({ currentDeck: curDeck(), decks: study().decks || [], currentLanguage: from(), deckLanguageOptions: deckOptions() }).map(group => {
      const box = el('div', 'linker-deck-group')
      box.append(el('p', 'linker-group-label', group.label))
      const chips = el('div', 'linker-chips')
      for (const row of group.decks) {
        const chosen = state.decks.includes(row.deck)
        const chip = button(`linker-deck${chosen ? ' on' : ''}`, { onClick: () => toggleDeck(row.deck), disabled: state.loading })
        chip.setAttribute('aria-pressed', String(chosen))
        if (chosen) chip.append(icon('check', 12))
        chip.append(row.deck)
        if (row.language) chip.append(el('span', 'linker-deck-language', ` · ${row.language}`))
        chips.append(chip)
      }
      box.append(chips)
      return box
    }))

    nodes.count.textContent = state.sync ? syncLabel() : state.cards.length ? `${state.cards.length.toLocaleString()} cards` : ''
    nodes.count.classList.toggle('busy', Boolean(state.sync))
    nodes.linesNote.textContent = `Only the first ${state.lineLimit} ${state.lineLimit === 1 ? 'line' : 'lines'} of each card`
    nodes.lineCount.textContent = String(state.lineLimit)
    nodes.fewer.disabled = state.lineLimit <= 1
    nodes.more.disabled = state.lineLimit >= MAX_CARD_SEARCH_LINE_LIMIT
    nodes.warning.textContent = state.warning
    nodes.warning.hidden = !state.warning

    // Why no card is linked yet, or where the linked one is.
    let note = ''
    let warn = false
    if (manuallySet()) {
      const matches = state.cards.filter(exactMatch).length
      note = matches
        ? `This word’s state was set by hand, so no card link was recorded. ${matches} matching ${matches === 1 ? 'card is' : 'cards are'} shown first: choose the right one and Link word.`
        : 'This word’s learning state was set by hand. No card link is recorded; choose other decks or search below if a card already exists.'
    } else if (linkedCardMissing()) {
      note = `Linked card ${knownCardId()} is not in the decks chosen. Choose its deck or resync to show it.`
      warn = true
    }
    nodes.note.textContent = note
    nodes.note.className = `message${warn ? ' warning' : ''}`
    nodes.note.hidden = !note

    // A sync running while the cards show.
    const pct = syncPct()
    nodes.syncBar.hidden = !(state.sync && state.cards.length)
    if (!nodes.syncBar.hidden) {
      nodes.syncBar.replaceChildren(icon('refresh', 13, 'spin'), el('span', 'grow', syncLabel()), ...(pct !== null ? [el('span', '', `${pct}%`)] : []))
    }
    nodes.formsRow.hidden = state.inspectOnly
    nodes.forms.disabled = false
    nodes.cancel.textContent = state.inspectOnly ? 'Close' : 'Cancel'
    renderResults()
  }

  function renderButton() {
    const already = linkedToWord(state.selected)
    nodes.link.hidden = state.inspectOnly
    nodes.link.textContent = already ? 'Already linked' : 'Link word'
    nodes.link.disabled = !state.word.trim() || !state.selected || already
  }

  function renderResults() {
    if (!dialog || !state.open) return
    renderButton()
    const box = nodes.results
    if ((state.loading || state.sync) && !state.cards.length) {
      const pct = syncPct()
      const bar = el('div', 'linker-progress')
      const fill = el('div', pct === null ? 'indeterminate' : '')
      if (pct !== null) fill.style.width = `${pct}%`
      bar.append(fill)
      box.replaceChildren(el('div', 'linker-loading', state.sync ? syncLabel() : 'Loading…'), bar, el('p', 'fine center', 'The first sync mirrors this deck and keeps running in the background.'))
      return
    }
    const found = results()
    const list = shown(found)
    if (!list.length) {
      box.replaceChildren(el('p', 'linker-empty', state.cards.length ? 'No cards match that text.' : 'No cards found in this deck.'))
      return
    }
    const rows = []
    if (!found.length && state.query.trim()) rows.push(el('p', 'linker-fallback', `No close match for “${state.query.trim()}”: showing all ${state.cards.length.toLocaleString()} cards.`))
    for (const card of list) rows.push(cardRow(card))
    box.replaceChildren(...rows)
  }

  function cardRow(card) {
    const chosen = state.selected?.cardId === card.cardId
    const row = button(`linker-card${chosen ? ' on' : ''}`, {
      onClick: () => { state.selected = chosen ? null : card; renderResults() }
    })
    row.setAttribute('role', 'option')
    row.setAttribute('aria-selected', String(chosen))
    const badges = el('span', 'linker-badges')
    if (chosen) badges.append(el('span', 'linker-badge strong', 'Selected'))
    else if (linkedToWord(card)) badges.append(el('span', 'linker-badge strong', 'Linked'))
    else if (manuallySet() && exactMatch(card)) badges.append(el('span', 'linker-badge match', 'Match'))
    const kind = search.matchLabel(card)
    if (kind) badges.append(el('span', 'linker-badge kind', kind))
    const cardState = normalizeState(card.state) || 'new'
    const stateBadge = el('span', 'linker-badge state', card.state || 'new')
    stateBadge.dataset.state = cardState
    badges.append(stateBadge)
    const text = el('span', 'linker-card-text')
    text.append(el('span', `linker-card-body${chosen ? ' full' : ''}`, card.text))
    const meta = el('span', 'linker-card-meta')
    meta.append(el('span', 'mono', `Card ${card.cardId}`))
    if (card.deck && state.decks.length > 1) meta.append(el('span', '', card.deck))
    const words = linkedWords(card)
    if (words.length) {
      const shownWords = chosen || words.length <= 6 ? words.join(', ') : `${words.slice(0, 6).join(', ')} +${words.length - 6} more`
      meta.append(el('span', linkedToWord(card) ? 'linked-here' : '', `already linked to ${shownWords}`))
    }
    text.append(meta)
    row.append(badges, text)
    return row
  }

  return {
    open,
    close,
    /** The words changed (a card added, a reload): the word's own card is chosen when it has one now. */
    async refresh() {
      if (!state.open) return
      const id = knownCardId()
      if (id && id !== lastKnownCardId) {
        lastKnownCardId = id
        const existing = state.cards.find(card => String(card?.cardId || '') === id)
        if (existing) state.selected = existing
        else {
          const decks = state.decks.length ? state.decks : [curDeck()].filter(Boolean)
          if (decks.length) await loadMirror(decks)
        }
      }
      lastKnownCardId = id
      render()
    },
    /** Another deck studied: its cards are read when the linker opens next. */
    deckChanged() {
      const deck = curDeck()
      state.decks = deck ? [deck] : []
      state.cardsKey = ''
      state.cards = []
      search.replace()
    }
  }
}
