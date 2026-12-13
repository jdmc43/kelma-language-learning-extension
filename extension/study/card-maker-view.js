// kelma.tech's Card Maker, as Study and the Media Helper showed it (PostCard,
// compact, with its queues on top, and CardComponent): the header with the
// queues, the counter (n/N), Flip, Redo, Reject and Accept; the card itself with
// its two faces — the front (Base meaning, its sentences, the picture with
// "Get another image") and the back (Learning word or phrase, its word audio and
// where it comes from, its sentences with their audio, the scene, forms,
// dialect, the reading blurred until tapped, the grammar explanation); the card
// opened over the panel when tapped (the panel is narrow, as kelma.tech's phone
// layout); the progress of a card being written or added; the word typed in,
// with this card's dialect and the translations Kelma suggests (Auto On/Off);
// and what happened (a plan's limit, an error, the free plan's cards left).
// The same view for every account: Kelma's cards when kelma.tech's own Card
// Maker isn't there, and the cards made from the learner's own sources.
//
// Cards have kelma.tech's shape: { id, english_word, english_sentences,
// non_english_word, non_english_sentences, img_url, image_source, image_side,
// image_attribution, image_warning, audio: { frontWordUrl, backWordUrl,
// backWordVideoUrl, sentenceUrls, sceneVideoUrl, sceneVideoPosterUrl },
// scene_word_audio, scene_word_clip, forms, dialect_word, dialect_transliteration,
// dialect, dialect_primary, transliteration, ipa, pronunciation_guide,
// grammar_explanation, generation_error, date, loading, uploading, swappingImage,
// progress: { label, step, total, pct } }.
import { button, creditBlock, debounced, el, icon } from './card-dom.js'
import { createDialectControls } from './card-dialect-controls.js'
import { cardWordAudio } from './word-audio-dialog.js'

export const CARD_WORD_MAX_LENGTH = 300

// kelma.tech's date: short date and time, 24-hour, in the learner's time (Kelma's
// server dates cards in UTC; toLocaleString shows them in local time).
export function formattedDate(value) {
  const time = Date.parse(value || '')
  if (!Number.isFinite(time)) return ''
  return new Date(time).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'medium', hour12: false })
}
/** Now, as Kelma's server dates a card. */
export const kelmaNow = () => new Date().toISOString()

// The card's words as reviewed (kelma.tech's utils/cardWords.js).
const normalizeWord = value => String(value ?? '').replace(/\s+/g, ' ').trim()
export const reviewedCardWords = card => ({ learningWord: normalizeWord(card?.non_english_word), baseWord: normalizeWord(card?.english_word) })
export function reviewedCardWordsChanged(card) {
  const words = reviewedCardWords(card)
  return words.learningWord !== normalizeWord(card?.original_non_english_word ?? card?.non_english_word) ||
    words.baseWord !== normalizeWord(card?.original_english_word ?? card?.english_word)
}

function normalizedForms(raw) {
  let list = []
  if (Array.isArray(raw)) list = raw
  else if (typeof raw === 'string') list = raw.split(/[;,]\s*|\s{2,}/).filter(Boolean)
  return list.map(item => {
    if (typeof item === 'string') return { label: item, full: item }
    const form = item?.form || item?.text || ''
    const desc = item?.description || item?.tag || item?.info || ''
    return { label: desc ? `${form} — ${desc}` : form, full: desc ? `${form} (${desc})` : form }
  }).filter(form => form.label)
}

// A dialect form that is only spelled differently isn't flagged (kelma.tech's dialectWordDiffers).
const compareForm = value => String(value || '').trim().toLowerCase()
  .replace(/[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06dc\u06df-\u06e8\u06ea-\u06ed]/g, '')
  .replace(/\u0640/g, '').replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627').replace(/\u0649/g, '\u064a')
  .replace(/\u0629/g, '\u0647').replace(/[\u0624\u0626]/g, '\u0621').replace(/\s+/g, ' ').trim()
export function dialectWordDiffers(dialectWord, standardWord) {
  const d = compareForm(dialectWord)
  const std = compareForm(standardWord)
  return Boolean(d && std && d !== std)
}

// kelma.tech's phone layout (the card opens over the page when tapped): a coarse
// pointer, or narrower than 768px — always so in the panel.
const mobileLike = () => window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 768

/**
 * The Card Maker in an element. queues: [{ value, label }]; cards(queue) gives
 * the queue's cards; editable(queue): their words can be edited and they can be
 * accepted; actions: { accept, reject, redo, queue(value), swapImage?, chooseWordAudio? }.
 * prompt: { deck(), languages() → { from, to }, placeholder, makeTitle,
 * translations(word) → Promise<string[]>, translationKey() (fetched again when it
 * changes), make(word, { dialect, mode, guide }), dialect: { kelma(), guide, localVoice,
 * source() → { dialect, mode } | null (the video's: locked) } } or null.
 */
export function createCardMakerView(root, {
  queues, cards, editable = () => true, actions, prompt = null,
  emptyMessage = () => 'No cards yet. Make a card or switch view mode.', extras = () => [],
  uploadingLabel = () => 'Uploading to KelmaSync…'
}) {
  let queue = queues[0].value
  let index = 0
  let flipped = false
  let modalOpen = false
  let loading = false
  let player = null
  let playing = ''
  let currentKey = ''
  const notes = { error: '', limit: '', free: null }

  // (Revealed readings and opened grammar stay so while the card is shown again.)
  const opened = new Set()
  const panel = el('div', 'cm-panel')
  const head = el('div', 'cm-head')
  const headBar = el('div', 'cm-head-slot')
  const headProgress = el('div', 'cm-head-slot')
  const headRow = el('div', 'cm-head-row')
  head.append(headBar, headProgress, headRow)
  const body = el('div', 'cm-body')
  panel.append(head, body)
  const messages = el('div', 'cm-messages')
  root.replaceChildren(panel)
  let promptBox = null
  let modal = null

  function stopAudio() {
    player?.pause()
    player = null
    playing = ''
    for (const video of document.querySelectorAll('video.cm-scene')) video.pause()
  }
  function play(url, key) {
    if (!url) return
    for (const video of document.querySelectorAll('video.cm-scene')) video.pause()
    if (player && playing === key) { stopAudio(); render(); return }
    stopAudio()
    const audio = new Audio(url)
    player = audio
    playing = key
    audio.onended = audio.onerror = () => { if (player === audio) { stopAudio(); render() } }
    void audio.play().catch(() => { if (player === audio) { stopAudio(); render() } })
    render()
  }

  const group = () => cards(queue) || []
  const current = () => group()[index] || null
  const keyOf = card => String(card?.id || card?.tempId || '')
  const hasCurrent = () => Boolean(current() && !current().loading)

  function headButton(name, title, onClick, { tone = '', disabled = false } = {}) {
    return button(`cm-icon${tone ? ` ${tone}` : ''}`, { title, icon: name, size: 20, disabled, onClick })
  }
  const onFlip = () => { if (hasCurrent()) { flipped = !flipped; render() } }
  const onRedo = () => { if (hasCurrent()) void actions.redo?.(current()) }
  const onReject = () => { if (hasCurrent()) void actions.reject(current()) }
  const onAccept = () => { const card = current(); if (card && !card.loading && !card.uploading) void actions.accept(card) }
  const prev = () => { if (index > 0) { index--; render() } }
  const next = () => { if (index < group().length - 1) { index++; render() } }

  // The current card's progress: the bar along the header, its step and percent
  // (patched in place, so the spinner and the stripe keep turning).
  function renderProgress() {
    const card = current()
    const progress = card?.progress || null
    const busy = Boolean(card && (card.loading || card.uploading))
    if (progress || busy) {
      let bar = headBar.firstElementChild
      if (!bar) { bar = el('div', 'cm-head-bar'); bar.append(el('div')); headBar.append(bar) }
      const fill = bar.firstElementChild
      fill.className = progress ? 'cm-head-fill' : 'cm-head-fill stripe'
      fill.style.width = progress ? `${progress.pct}%` : ''
    } else headBar.replaceChildren()
    if (progress) {
      let row = headProgress.firstElementChild
      if (!row) {
        row = el('div', 'cm-progress')
        row.append(el('span', 'cm-spin'), el('span', 'cm-progress-label'), el('span', 'cm-progress-steps'))
        headProgress.append(row)
      }
      row.children[1].textContent = progress.label
      row.children[2].textContent = `Step ${progress.step}/${progress.total} · ${progress.pct}%`
    } else headProgress.replaceChildren()
  }
  // A card's overlay (written, added, its image replaced), patched in place.
  function patchOverlay(wrap, card) {
    let box = wrap.querySelector(':scope > .kcard-overlay')
    if (!(card.loading || card.uploading || card.swappingImage || card.progress)) { box?.remove(); return }
    if (!box) {
      box = el('div', 'kcard-overlay')
      const bar = el('div', 'kcard-overlay-bar')
      bar.append(el('div'))
      box.append(bar, el('div', 'kcard-spinner'), el('span', 'kcard-overlay-label'), el('span', 'kcard-overlay-steps'))
      wrap.append(box)
    }
    const fill = box.querySelector('.kcard-overlay-bar > div')
    fill.className = card.progress ? 'kcard-overlay-fill' : 'kcard-overlay-fill stripe'
    fill.style.width = card.progress ? `${card.progress.pct}%` : ''
    box.querySelector('.kcard-overlay-label').textContent = card.progress?.label || (card.uploading ? uploadingLabel() : card.swappingImage ? 'Replacing image…' : 'Generating card…')
    const steps = box.querySelector('.kcard-overlay-steps')
    steps.textContent = card.progress ? `Step ${card.progress.step} of ${card.progress.total} · ${card.progress.pct}%` : ''
    steps.hidden = !card.progress
  }

  function renderHead() {
    renderProgress()
    const line = headRow
    line.replaceChildren()
    // The queues, beside the counter (Study's side panel).
    if (queues.length > 1) {
      const toggle = el('div', 'cm-queues')
      toggle.setAttribute('role', 'group')
      toggle.setAttribute('aria-label', 'Card queue')
      for (const item of queues) {
        const choice = button('', {
          text: item.label,
          onClick: () => {
            if (queue === item.value) return
            queue = item.value
            index = 0
            flipped = false
            stopAudio()
            actions.queue?.(queue)
            render()
          }
        })
        choice.setAttribute('aria-pressed', String(queue === item.value))
        toggle.append(choice)
      }
      line.append(toggle)
    }
    const total = group().length
    const nav = el('div', 'cm-nav')
    nav.append(
      headButton('prev', 'Previous', prev, { disabled: index <= 0 }),
      el('span', 'cm-count', `${total ? index + 1 : 0}/${total}`),
      headButton('next', 'Next', next, { disabled: index >= total - 1 })
    )
    const has = hasCurrent()
    const acts = el('div', 'cm-actions')
    acts.append(headButton('flip', 'Flip', onFlip, { disabled: !has }))
    if (editable(queue)) {
      acts.append(
        headButton('redo', 'Redo', onRedo, { disabled: !has || !actions.redo }),
        headButton('reject', 'Reject', onReject, { tone: 'danger', disabled: !has }),
        headButton('accept', 'Accept', onAccept, { tone: 'ok', disabled: !has })
      )
    }
    line.append(nav, acts)
  }

  // CardImage: the picture, its credit, and (on the side facing the learner) "Get another image".
  function picture(card, canSwap) {
    const box = el('div', 'kcard-image')
    const frame = el('div', 'kcard-image-frame')
    const img = el('img')
    img.src = card.img_url
    img.alt = ''
    img.addEventListener('error', () => { img.replaceWith(el('div', 'kcard-image-missing', 'Image unavailable')) }, { once: true })
    frame.append(img)
    if (canSwap) {
      const swap = button('kcard-swap', {
        title: 'Choose a different cached, stock, or generated image',
        label: 'Get another image',
        icon: 'redo',
        size: 16,
        disabled: Boolean(card.swappingImage),
        stop: true,
        onClick: () => void actions.swapImage(card)
      })
      if (card.swappingImage) swap.classList.add('spinning')
      frame.append(swap)
    }
    box.append(frame)
    const credit = creditBlock(card.image_attribution)
    if (credit) box.append(credit)
    return box
  }

  // CardComponent: the two faces.
  function renderCard(card) {
    const canEdit = editable(queue)
    const audio = card.audio || {}
    const sentenceUrls = Array.isArray(audio.sentenceUrls) ? audio.sentenceUrls : []
    const scenePicture = card.image_source === 'scene' || card.image_side === 'answer'
    const wrap = el('div', 'kcard')
    wrap.cardRef = card
    const cardKey = keyOf(card)
    const inner = el('div', `kcard-inner${flipped ? ' flipped' : ''}`)

    const labelled = text => el('span', 'kcard-label', text)
    const wordInput = (field, label) => {
      const input = el('input', 'kcard-input')
      input.type = 'text'
      input.value = String(card[field] || '')
      input.maxLength = CARD_WORD_MAX_LENGTH
      input.dir = 'auto'
      input.readOnly = !canEdit
      input.setAttribute('aria-label', label)
      input.addEventListener('click', event => event.stopPropagation())
      input.addEventListener('input', () => { card[field] = input.value })
      return input
    }
    const smallButton = (text, onClick, extra = {}) => button(`kcard-small${extra.className ? ` ${extra.className}` : ''}`, { text, stop: true, onClick, ...extra })

    // Front (in flow: its height is the card's)
    const front = el('div', 'kcard-face kcard-front')
    const frontBody = el('div', 'kcard-scroll')
    frontBody.append(labelled('Base meaning'), wordInput('english_word', 'Base card meaning'))
    if (card.generation_error) {
      const error = el('p', 'kcard-error', card.generation_error)
      error.setAttribute('role', 'alert')
      frontBody.append(error)
    }
    if (audio.frontWordUrl) frontBody.append(smallButton(playing === 'front' ? 'Stop word audio' : 'Play word audio', () => play(audio.frontWordUrl, 'front')))
    for (const sentence of card.english_sentences || []) if (sentence) frontBody.append(el('p', 'kcard-sentence', sentence))
    // The picture is on the English side, except a scene's frame (with the answer).
    if (card.img_url && !scenePicture) frontBody.append(picture(card, Boolean(actions.swapImage && canEdit && !flipped)))
    if (card.image_warning) frontBody.append(el('p', 'kcard-warning', card.image_warning))
    front.append(frontBody)
    const date = formattedDate(card.date)
    if (date) front.append(el('div', 'kcard-date', date))

    // Back (over the front, its height; scrolls when taller)
    const back = el('div', 'kcard-face kcard-back')
    const backBody = el('div', 'kcard-scroll')
    backBody.append(labelled('Learning word or phrase'), wordInput('non_english_word', 'Learning card word or phrase'))
    if (audio.backWordUrl) {
      const row = el('div', 'kcard-row')
      row.append(smallButton(playing === 'back' ? 'Stop word audio' : 'Play word audio', () => play(audio.backWordUrl, 'back')))
      // The word's audio can be exchanged: the word as spoken in the video, or an AI voice.
      if (actions.chooseWordAudio && canEdit) {
        const wordAudio = cardWordAudio(card)
        const choose = smallButton(wordAudio.label, () => { stopAudio(); render(); void actions.chooseWordAudio(card) }, {
          className: 'kcard-word-audio',
          title: wordAudio.hasClip ? 'Choose the word audio: from the video, or an AI voice' : 'Change the word’s AI voice'
        })
        choose.prepend(icon('flip', 14))
        choose.dataset.cardWordAudio = ''
        choose.dataset.cardWordAudioUse = wordAudio.use
        row.append(choose)
      }
      backBody.append(row)
    }
    let sceneVideo = null
    ;(card.non_english_sentences || []).forEach((sentence, i) => {
      if (!sentence) return
      const row = el('div', 'kcard-line')
      const text = el('p', '', sentence)
      text.dir = 'auto'
      row.append(text)
      if (sentenceUrls[i]) {
        const key = `sentence-${i}`
        const on = playing === key
        const speaker = button('kcard-speaker', {
          title: on ? 'Stop sentence audio' : `Play sentence ${i + 1} audio`,
          icon: on ? 'stop' : 'speaker',
          size: on ? 14 : 16,
          stop: true,
          onClick: () => {
            // The first line plays the scene's clip (picture and sound) when there is one.
            if (i === 0 && sceneVideo) {
              stopAudio()
              if (!sceneVideo.paused) { sceneVideo.pause(); return }
              sceneVideo.currentTime = 0
              void sceneVideo.play().catch(() => {})
              return
            }
            play(sentenceUrls[i], key)
          }
        })
        speaker.setAttribute('aria-pressed', String(on))
        row.append(speaker)
      }
      backBody.append(row)
    })
    if (audio.sceneVideoUrl) {
      sceneVideo = el('video', 'cm-scene')
      sceneVideo.src = `${audio.sceneVideoUrl}#t=0.001`
      if (audio.sceneVideoPosterUrl) sceneVideo.poster = audio.sceneVideoPosterUrl
      sceneVideo.controls = true
      sceneVideo.playsInline = true
      sceneVideo.preload = 'metadata'
      sceneVideo.dataset.cardSceneClip = ''
      sceneVideo.addEventListener('click', event => event.stopPropagation())
      backBody.append(sceneVideo)
    }
    // Without the scene's clip, its frame (cards written on the learner's key keep both
    // the frame and a picture of the word, as Kelma's keep the clip and a picture).
    if (!audio.sceneVideoUrl && audio.sceneFrameUrl) {
      const frame = el('img', 'cm-scene')
      frame.src = audio.sceneFrameUrl
      frame.alt = ''
      backBody.append(frame)
    }
    if (card.img_url && scenePicture) backBody.append(picture(card, Boolean(actions.swapImage && canEdit && flipped)))
    const forms = normalizedForms(card.forms)
    if (forms.length) {
      const box = el('div', 'kcard-forms')
      box.append(el('div', 'kcard-forms-title', 'Forms'))
      const list = el('ul')
      for (const form of forms) { const item = el('li', '', form.label); item.title = form.full; list.append(item) }
      box.append(list)
      backBody.append(box)
    }
    if (card.dialect_primary && card.dialect) {
      const marker = el('div', 'kcard-dialect-mark')
      marker.append(el('span', '', `🗣 ${card.dialect}`))
      backBody.append(marker)
    }
    if (card.dialect_word) {
      const row = el('div', 'kcard-dialect')
      const differs = dialectWordDiffers(card.dialect_word, card.non_english_word)
      const word = el('span', `kcard-dialect-word ${differs ? 'differs' : 'same'}`)
      if (differs) word.append(el('span', 'kcard-bang', '! '))
      word.append(card.dialect_word)
      row.append(word)
      if (card.dialect_transliteration) row.append(blurred(card.dialect_transliteration, 'kcard-dialect-translit', `${cardKey}:dialect`))
      if (card.dialect_primary) row.append(el('span', 'kcard-muted', '(Standard)'))
      else if (card.dialect) row.append(el('span', 'kcard-muted', `(${card.dialect})`))
      backBody.append(row)
    }
    if (card.transliteration || card.ipa) {
      const row = el('div', 'kcard-translit-row')
      const value = el('span', 'kcard-blur kcard-translit')
      if (card.transliteration) value.append(el('span', '', card.transliteration))
      if (card.ipa) value.append(el('span', card.transliteration ? 'kcard-ipa gap' : 'kcard-ipa', `[ ${card.ipa} ]`))
      reveal(value, `${cardKey}:reading`)
      row.append(value)
      backBody.append(row)
    }
    if (card.pronunciation_guide) backBody.append(el('p', 'kcard-guide', `Pronunciation guide: ${card.pronunciation_guide}`))
    if (card.grammar_explanation) {
      const details = el('details', 'kcard-grammar')
      details.open = opened.has(`${cardKey}:grammar`)
      details.addEventListener('toggle', () => { if (details.open) opened.add(`${cardKey}:grammar`); else opened.delete(`${cardKey}:grammar`) })
      details.addEventListener('click', event => event.stopPropagation())
      details.append(el('summary', '', 'Grammar explanation'), el('p', '', card.grammar_explanation))
      backBody.append(details)
    }
    back.append(backBody)
    if (date) back.append(el('div', 'kcard-date', date))

    inner.append(front, back)
    wrap.append(inner)

    // Loading / adding / replacing the image, with its progress
    patchOverlay(wrap, card)
    return wrap
  }
  // Blurred until tapped (the Anki card's spoiler).
  function reveal(node, key) {
    const set = shown => {
      node.classList.toggle('shown', shown)
      node.title = shown ? 'Tap to hide' : 'Tap to reveal'
    }
    set(opened.has(key))
    node.addEventListener('click', () => {
      if (opened.has(key)) opened.delete(key)
      else opened.add(key)
      set(opened.has(key))
    })
  }
  function blurred(text, className, key) {
    const node = el('span', `kcard-blur ${className}`, text)
    reveal(node, key)
    return node
  }
  // Rebuilding a card keeps the word being typed (its focus and caret) and where its back was scrolled.
  function keepingFocus(container, rebuild) {
    const focused = container.contains(document.activeElement) ? document.activeElement : null
    const label = focused?.classList.contains('kcard-input') ? focused.getAttribute('aria-label') : ''
    const caret = label ? [focused.selectionStart, focused.selectionEnd] : null
    const scrolled = container.querySelector('.kcard-back')?.scrollTop || 0
    const before = container.querySelector('.kcard')?.cardRef
    rebuild()
    const after = container.querySelector('.kcard')
    if (!after || after.cardRef !== before) return
    const back = after.querySelector('.kcard-back')
    if (back && scrolled) back.scrollTop = scrolled
    if (!label) return
    const input = after.querySelector(`.kcard-input[aria-label="${label}"]`)
    input?.focus()
    try { input?.setSelectionRange(...caret) } catch {}
  }

  function renderBody() {
    keepingFocus(body, fillBody)
  }
  function fillBody() {
    body.replaceChildren()
    const list = group()
    if (index >= list.length) index = Math.max(0, list.length - 1)
    const card = current()
    // Every other card starts on its front (the picture's side), and the card over the panel closes.
    if (keyOf(card) !== currentKey) { currentKey = keyOf(card); flipped = false; modalOpen = false }
    if (loading) { body.append(el('p', 'cm-empty', 'Loading…')); return }
    if (!card) { body.append(el('p', 'cm-empty', emptyMessage(queue))); return }
    const holder = el('div', 'cm-card-wrap')
    // Tapped, the card opens over the panel (kelma.tech's phone layout).
    holder.addEventListener('click', () => { if (mobileLike() && hasCurrent()) { modalOpen = true; renderModal() } })
    holder.append(renderCard(card))
    body.append(holder)
    // (KelmaConnect: Update last card, Open Add screen — asbplayer's, beside kelma.tech's.)
    const more = !card.loading && !card.uploading ? extras(card, queue) : []
    if (more.length) {
      const row = el('div', 'cm-extras')
      for (const { label, run } of more) row.append(button('cm-extra', { text: label, onClick: () => void run(card) }))
      body.append(row)
    }
  }

  // The card over the panel: its own Previous, Next, Refresh, Flip, Reject, Accept, and Close.
  function renderModal() {
    const card = hasCurrent() ? current() : null
    if (!modalOpen || !card) {
      modalOpen = false
      modal?.remove()
      modal = null
      return
    }
    if (!modal) {
      modal = el('div', 'cm-modal')
      modal.addEventListener('click', event => { if (event.target === modal) closeModal() })
      document.body.append(modal)
    }
    const box = el('div', 'cm-modal-box card-maker')
    const tools = el('div', 'cm-modal-tools')
    const tool = (name, title, onClick, { tone = '', disabled = false } = {}) => button(`cm-modal-tool${tone ? ` ${tone}` : ''}`, { title, icon: name, size: 16, disabled, onClick })
    tools.append(
      tool('prev', 'Previous', prev, { disabled: index <= 0 }),
      tool('next', 'Next', next, { disabled: index >= group().length - 1 })
    )
    if (editable(queue)) tools.append(tool('redo', 'Refresh', onRedo, { disabled: !actions.redo }))
    tools.append(tool('flip', 'Flip', onFlip))
    if (editable(queue)) tools.append(tool('reject', 'Reject', onReject, { tone: 'danger' }), tool('accept', 'Accept', onAccept, { tone: 'ok', disabled: card.uploading }))
    const preview = el('div', 'cm-modal-card')
    preview.append(renderCard(card))
    box.append(tools, preview, button('cm-modal-close', { text: 'Close', onClick: closeModal }))
    keepingFocus(modal, () => modal.replaceChildren(box))
  }
  function closeModal() { modalOpen = false; renderModal() }
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && modalOpen && !document.querySelector('.cm-overlay')) closeModal() })

  // ---- The prompt: a word typed in, this card's dialect, translations, Make card ----
  const promptState = { word: '', translations: [], showAll: false, auto: true, key: '' }
  let dialectControls = null
  let fetchTicket = 0
  const fetchTranslations = debounced(async () => {
    if (!promptState.auto || !prompt?.translations) return
    const word = promptState.word
    const mine = ++fetchTicket
    const list = word ? await prompt.translations(word).catch(() => []) : []
    if (mine !== fetchTicket || word !== promptState.word) return
    promptState.translations = list
    renderPrompt()
  }, 1000, 3000)
  function setWord(text) {
    promptState.word = text
    promptState.translations = []
    fetchTicket++
    fetchTranslations()
    renderPrompt()
  }

  function renderPrompt() {
    if (!prompt) return
    if (!promptBox) {
      promptBox = el('div', 'cm-prompt')
      const field = el('div')
      const label = el('label', 'cm-prompt-label', 'Word or phrase')
      const input = el('input', 'cm-prompt-input')
      input.type = 'text'
      input.placeholder = prompt.placeholder || 'e.g., laufen / to run'
      input.dir = 'auto'
      input.autocomplete = 'off'
      input.spellcheck = false
      label.htmlFor = input.id = `cm-word-${Math.random().toString(36).slice(2, 8)}`
      input.addEventListener('input', () => setWord(input.value))
      const deck = el('p', 'cm-prompt-deck')
      field.append(label, input, deck)
      if (prompt.dialect) {
        dialectControls = createDialectControls({ kelma: prompt.dialect.kelma, guide: prompt.dialect.guide, localVoice: prompt.dialect.localVoice })
        field.append(dialectControls.el)
      }
      const chips = el('div', 'cm-chips')
      field.append(chips)
      const foot = el('div', 'cm-prompt-foot')
      const auto = el('button', 'cm-auto')
      auto.type = 'button'
      auto.addEventListener('click', () => { promptState.auto = !promptState.auto; renderPrompt() })
      const make = button('cm-make', {
        text: 'Make card',
        title: prompt.makeTitle || '',
        onClick: () => {
          const word = promptState.word
          if (!word || !makeReady()) return
          prompt.make(word, dialectControls?.state() || { dialect: '', mode: false, guide: '' })
        }
      })
      foot.append(auto, make)
      promptBox.append(field, foot)
      root.append(promptBox, messages)
    }
    const input = promptBox.querySelector('.cm-prompt-input')
    if (input.value !== promptState.word) input.value = promptState.word
    promptBox.querySelector('.cm-prompt-deck').replaceChildren('Deck: ', el('span', '', prompt.deck() || '—'))
    const { from } = prompt.languages?.() || {}
    const source = prompt.dialect?.source?.() || null
    dialectControls?.update({ language: from || '', text: promptState.word, deck: prompt.deck() || '', locked: Boolean(source?.dialect), dialect: source?.dialect || '', mode: source?.mode === true })
    // Translations (chips): up to four, or all.
    const chips = promptBox.querySelector('.cm-chips')
    const unique = [...new Set((promptState.translations || []).map(text => String(text || '').trim()).filter(Boolean))]
    const signature = JSON.stringify([unique, promptState.showAll])
    if (chips.dataset.signature !== signature) chips.replaceChildren()
    chips.dataset.signature = signature
    if (unique.length && !chips.firstChild) {
      const titleRow = el('p', 'cm-chips-title', 'Translations ')
      titleRow.append(el('span', 'cm-chips-count', `(${unique.length})`))
      const row = el('div', 'cm-chip-row')
      for (const text of promptState.showAll ? unique : unique.slice(0, 4)) {
        row.append(button('cm-chip', { text, title: `Use: ${text}`, onClick: () => setWord(text) }))
      }
      chips.append(titleRow, row)
      if (unique.length > 4) chips.append(button('cm-show-all', { text: promptState.showAll ? 'Show less' : 'Show all', onClick: () => { promptState.showAll = !promptState.showAll; renderPrompt() } }))
    }
    const auto = promptBox.querySelector('.cm-auto')
    if (auto.getAttribute('aria-pressed') !== String(promptState.auto)) {
      auto.className = `cm-auto${promptState.auto ? ' on' : ''}`
      auto.setAttribute('aria-pressed', String(promptState.auto))
      auto.replaceChildren(icon(promptState.auto ? 'accept' : 'reject', 16), el('span', '', promptState.auto ? 'Auto On' : 'Auto Off'))
    }
    promptBox.querySelector('.cm-make').disabled = !promptState.word || !makeReady()
  }
  function makeReady() {
    const { from, to } = prompt.languages?.() || {}
    return Boolean(prompt.deck() && from && to)
  }
  // (Kelma suggests translations again when the video's dialect mode changes.)
  function watchTranslationKey() {
    const key = prompt?.translationKey?.() || ''
    if (key !== promptState.key) { promptState.key = key; if (promptState.word) fetchTranslations() }
  }

  // What happened: a plan's limit (it says what to do), an error, the free plan's cards left today.
  function renderMessages() {
    messages.replaceChildren()
    if (notes.limit) { const p = el('p', 'cm-limit', notes.limit); p.dataset.cardLimit = ''; messages.append(p) }
    else if (notes.error) messages.append(el('p', 'cm-error', `Error: ${notes.error}`))
    if (notes.free) {
      const p = el('p', 'cm-free', `Free plan: ${Math.max(0, notes.free.limit - notes.free.used)} of ${notes.free.limit} cards left today`)
      p.dataset.freeCards = ''
      messages.append(p)
    }
    if (!prompt && !messages.isConnected) root.append(messages)
  }

  function render() {
    renderHead()
    renderBody()
    renderPrompt()
    watchTranslationKey()
    renderMessages()
    renderModal()
  }

  // A card's progress moved on: only its bar, step and overlay change.
  function progress(card) {
    if (card === current()) renderProgress()
    for (const wrap of document.querySelectorAll('.kcard')) if (wrap.cardRef === card) patchOverlay(wrap, card)
  }

  render()
  return {
    render,
    progress,
    get queue() { return queue },
    /** Shows a queue (and its newest card, or a given one). */
    show(nextQueue, card = null) {
      if (nextQueue && nextQueue !== queue) { queue = nextQueue; flipped = false; stopAudio() }
      const list = group()
      if (card) { const at = list.indexOf(card); if (at >= 0) index = at }
      render()
    },
    focus(card) { const at = group().indexOf(card); if (at >= 0) { index = at; render() } },
    /** The word under Make card (a word tapped on the video, as kelma.tech's setWordFromSubtitle). */
    setWord,
    /** { error, limit, free } — any of them. */
    note(next) { Object.assign(notes, next); renderMessages() },
    setLoading(value) { loading = Boolean(value); render() },
    /** The prompt's card dialect (for a card made from the word panel). */
    dialect: () => dialectControls?.state() || { dialect: '', mode: false, guide: '' },
    stop() { stopAudio(); closeModal() }
  }
}

/**
 * The staged progress kelma.tech shows while a card is written or added: each
 * stage advances with time (to 90 %) until done(). onChange re-renders.
 */
export function cardTimeline(card, stages, onChange) {
  const EST = { text: 2600, audio: 3200, image: 12000, upload: 2200, link: 1500, scene: 2500 }
  let at = 0
  let started = Date.now()
  const apply = pct => { card.progress = { label: stages[at].label, step: at + 1, total: stages.length, pct: Math.max(1, Math.min(90, Math.round(pct))) }; onChange() }
  apply(0)
  const timer = setInterval(() => {
    const duration = EST[stages[at].key] || 3000
    const elapsed = Date.now() - started
    apply(((at + Math.min(0.92, elapsed / duration)) / stages.length) * 100)
    if (elapsed >= duration && at < stages.length - 1) { at++; started = Date.now() }
  }, 200)
  return {
    done() { clearInterval(timer); card.progress = { label: 'Done', step: stages.length, total: stages.length, pct: 100 }; onChange(); setTimeout(() => { card.progress = null; onChange() }, 500) },
    fail() { clearInterval(timer); card.progress = null; onChange() }
  }
}
