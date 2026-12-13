// kelma.tech's "Word audio" (WordAudioModal, with useWordAudioChoice): a card's
// word audio is the word as spoken in the video (a card made with its scene) or
// an AI voice — each listened to here, "Use" puts it on the card, and the AI
// voice can be made again with another model or voice (⋯).
import { button, el, overlay } from './card-dom.js'
import { createPronunciationButton } from './pronunciation-button.js'

/** Where the card's word audio comes from now, and what else it could be (kelma.tech's cardWordAudio). */
export function cardWordAudio(card) {
  const fromVideo = card?.scene_word_audio === true
  // (A card made before clips were kept has its clip as its word audio.)
  const hasClip = fromVideo || card?.scene_word_clip === true
  return {
    use: fromVideo ? 'video' : 'ai',
    hasClip,
    clipUrl: fromVideo ? String(card?.audio?.backWordUrl || '') : String(card?.audio?.backWordVideoUrl || ''),
    label: fromVideo ? 'From the video' : hasClip ? 'AI voice' : 'Change voice'
  }
}

/** What the card's word is pronounced from, as when it was made (kelma.tech's cardWordPronunciation). */
export function cardWordPronunciation(card) {
  const dialectMode = card?.dialect_primary === true
  return {
    text: String(card?.non_english_word || '').trim(),
    language: String(card?.from_language || '').trim(),
    dialect: dialectMode ? String(card?.dialect || '').trim() : '',
    context: String(card?.pronunciation_context || card?.non_english_sentences?.[0] || '').trim(),
    pronunciationGuide: dialectMode ? String(card?.pronunciation_guide || '').trim() : '',
    deck: String(card?.deck_name || card?.deckName || '').trim()
  }
}

/** api(): Kelma's API; changed(): the Card Maker re-renders. */
export function createWordAudioDialog({ api, changed }) {
  let modal = null
  let card = null
  let busy = '' // '' | 'video' | 'ai'
  let error = ''
  let clip = null
  let playingClip = false
  let voice = null

  function stopClip() {
    if (clip) { clip.pause(); clip.onended = null; clip.onerror = null; clip = null }
    playingClip = false
  }
  async function toggleClip() {
    if (playingClip) { stopClip(); render(); return }
    const url = cardWordAudio(card).clipUrl
    if (!url) return
    stopClip()
    const audio = new Audio(url)
    clip = audio
    playingClip = true
    audio.onended = audio.onerror = () => { if (clip === audio) { stopClip(); render() } }
    render()
    try { await audio.play() } catch { if (clip === audio) { stopClip(); render() } }
  }

  function show(target) {
    if (busy || !target?.id) return
    card = target
    error = ''
    stopClip()
    modal = overlay('wad-overlay', {
      onClose: () => {
        // (The voice's own regenerate panel closes first.)
        if (document.querySelector('[role="dialog"][aria-label="Regenerate pronunciation"]')) return
        close()
      }
    })
    voice = createPronunciationButton({
      kelma: api,
      props: () => cardWordPronunciation(card),
      compact: true,
      regenerateAlways: true,
      onRegenerated: () => void apply('ai')
    })
    render()
  }
  function close() {
    if (busy) return
    stopClip()
    voice?.destroy()
    voice = null
    modal?.remove()
    modal = null
    error = ''
  }

  // use: 'video' | 'ai' (the AI voice that is current for the word: after it was made again, that one).
  async function apply(use) {
    const target = card
    if (!target?.id || busy || (use !== 'video' && use !== 'ai')) return
    busy = use
    error = ''
    render()
    try {
      const data = await api().cardWordAudio({ cardId: target.id, use, ...(use === 'ai' ? { text: String(target.non_english_word || '').trim() } : {}) }) || {}
      if (!data.ok) throw new Error(data.error || 'Could not change the word audio.')
      Object.assign(target, {
        scene_word_audio: data.scene_word_audio === true,
        scene_word_clip: data.scene_word_clip === true,
        audio: { ...(target.audio || {}), ...(data.audio || {}) },
        ...(Array.isArray(data.audio_attributions) ? { audio_attributions: data.audio_attributions } : {})
      })
      changed()
    } catch (err) {
      error = err?.message || 'Could not change the word audio.'
    } finally {
      busy = ''
      render()
    }
  }

  function option(kind, { play, title, text, inUse }) {
    const row = el('div', `wad-option${inUse ? ' on' : ''}`)
    row.dataset.wordAudioOption = kind
    const words = el('div', 'wad-text')
    words.append(el('p', 'wad-title', title), el('p', 'wad-note', text))
    row.append(play, words)
    if (inUse && !(kind === 'ai' && busy === 'ai')) row.append(el('span', 'wad-in-use', 'In use'))
    else row.append(button('wad-use', { text: busy === kind ? 'Switching…' : 'Use', disabled: Boolean(busy), onClick: () => void apply(kind) }))
    return row
  }

  function render() {
    if (!modal || !card) return
    const state = cardWordAudio(card)
    const section = el('section', 'wad')
    section.setAttribute('role', 'dialog')
    section.setAttribute('aria-modal', 'true')
    section.setAttribute('aria-labelledby', 'wad-title')
    section.dataset.wordAudioModal = ''
    const header = el('header', 'wad-head')
    const titles = el('div', 'wad-titles')
    const h2 = el('h2', '', 'Word audio')
    h2.id = 'wad-title'
    titles.append(h2, el('p', '', card.non_english_word))
    header.append(titles, button('wad-x', { label: 'Close', icon: 'reject', size: 16, disabled: Boolean(busy), onClick: close }))
    const body = el('div', 'wad-body')
    if (state.hasClip) {
      const play = button(`pron-play${playingClip ? ' playing' : ''}`, {
        title: playingClip ? 'Stop' : 'Play the word from the video',
        icon: playingClip ? 'stop' : 'speaker',
        disabled: !state.clipUrl,
        onClick: () => void toggleClip()
      })
      play.setAttribute('aria-pressed', String(playingClip))
      body.append(option('video', { play, title: 'From the video', text: 'The word as it is spoken in the line.', inUse: state.use === 'video' }))
    }
    voice.refresh()
    body.append(option('ai', { play: voice.el, title: 'AI voice', text: 'A generated voice. ⋯ makes it again with another model or voice.', inUse: state.use === 'ai' }))
    if (!state.hasClip && card.image_source === 'scene') body.append(el('p', 'wad-muted', 'This card has no audio of the word from its video.'))
    if (error) body.append(el('p', 'wad-error', error))
    const footer = el('footer', 'wad-foot')
    footer.append(button('wad-done', { text: 'Done', disabled: Boolean(busy), onClick: close }))
    section.append(header, body, footer)
    modal.back.replaceChildren(section)
  }

  return { show, close }
}

