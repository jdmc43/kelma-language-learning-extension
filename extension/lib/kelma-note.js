// Kelma's card as a note: the same Front and Back Kelma's server builds when it
// adds a card to KelmaSync (anki_ai_fastify services/card-upload.js), in its note
// type (utils/kelma_sync_v2.js), with the reverse card when the deck is studied
// both ways. Used for every card the extension adds — through KelmaSync or
// Kelma Review or Anki on this computer — so they are Kelma's cards wherever they go.
//
// The card has kelma.tech's shape (english_word, non_english_word,
// english_sentences, non_english_sentences, forms, ipa, transliteration,
// dialect_word, dialect_transliteration, dialect, dialect_primary,
// pronunciation_guide, grammar_explanation, image_source, image_side,
// image_attribution, audio_attributions, verbatim_card, id). Its files are the
// media as data: { frontWord, backWord, sentences: [], sceneVideo, scenePoster,
// sceneFrame, image } — each { data (base64), ext } or null.

export const KELMA_NOTE_TYPE = 'Anki_Upload_API_Basic'
export const KELMA_NOTE_TYPE_ID = 8800000000000001
export const KELMA_NOTE_FRONT = '{{Front}}'
export const KELMA_NOTE_BACK = '{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}'
export const KELMA_NOTE_CSS = '.card { font-family: Arial; font-size: 20px; text-align: center; color: black; background-color: white; }'

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;')
}
// Card text is plain text, shown as written: only what would be read as markup
// is escaped (quotes stay as they are, as in the notes Kelma's server builds).
const text = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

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

/** A scene's frame (and a picture that replaced it) goes with the answer (utils/scene_card.js). */
export const pictureOnAnswerSide = card => card?.image_source === 'scene' || card?.image_side === 'answer'

function textListToHtml(list, suffixes = []) {
  return Array.isArray(list) ? list.filter(Boolean).map((item, index) => `${text(item)}${suffixes[index] || ''}`).join('<br>') : ''
}

function grammarDropdown(card) {
  const explanation = String(card?.grammar_explanation || '').trim()
  if (!explanation) return ''
  const body = escapeHtml(explanation).replace(/\r?\n/g, '<br>')
  return '<br><br><details style="text-align:left;border:1px solid #c7d2fe;border-radius:8px;padding:8px 10px">' +
    '<summary style="cursor:pointer;font-weight:600;color:#4f46e5">Grammar explanation</summary>' +
    `<div style="margin-top:8px;line-height:1.45">${body}</div></details>`
}

function safeHttpsLink(value) {
  try {
    const url = new URL(String(value || ''))
    return url.protocol === 'https:' && !url.username && !url.password ? escapeHtml(url.toString()) : ''
  } catch {
    return ''
  }
}

function audioAttribution(card) {
  const rows = Array.isArray(card?.audio_attributions) ? card.audio_attributions : []
  const unique = [...new Map(rows.filter(row => row?.type === 'wikimedia' && row?.url).map(row => [String(row.url), row])).values()]
  if (!unique.length) return ''
  const links = unique.map(row => {
    const sourceUrl = safeHttpsLink(row.url)
    const licenseUrl = safeHttpsLink(row.licenseUrl)
    const artist = escapeHtml(row.artist || 'Wikimedia Commons contributor')
    const license = escapeHtml(row.license || 'Commons license')
    const credit = sourceUrl ? `<a href="${sourceUrl}">${artist}</a>` : artist
    const terms = licenseUrl ? `<a href="${licenseUrl}">${license}</a>` : license
    return `${credit}, ${terms}`
  }).join('; ')
  return `<br><br><small style="opacity:.65">Human pronunciation audio: ${links}</small>`
}

function imageAttribution(card) {
  const row = card?.image_attribution && typeof card.image_attribution === 'object' ? card.image_attribution : null
  const credit = String(row?.text || '').trim()
  if (!credit) return ''
  const sourceUrl = safeHttpsLink(row?.sourceUrl)
  const licenseUrl = safeHttpsLink(row?.licenseUrl)
  const license = escapeHtml(row?.license || 'License terms')
  const shown = sourceUrl ? `<a href="${sourceUrl}">${escapeHtml(credit)}</a>` : escapeHtml(credit)
  const terms = licenseUrl ? ` · <a href="${licenseUrl}">${license}</a>` : ''
  return `<br><small style="opacity:.65">Image: ${shown}${terms}</small>`
}

const mediaFilenameSafe = name => String(name || '').split(/[\\/]/).pop().replace(/[^A-Za-z0-9._-]/g, '_')
const stemOf = value => String(value || '').trim().replace(/\s+/g, '_')

/** The card's files under Kelma's names (buildCardAudioFilenames), each with its own type. */
export function kelmaNoteMedia(card, files = {}) {
  const english = stemOf(card?.original_english_word || card?.english_word)
  const foreign = stemOf(card?.original_non_english_word || card?.non_english_word)
  const safeId = mediaFilenameSafe(String(card?.id || ''))
  const unique = name => (safeId && name ? `${safeId}-${name}` : name)
  const mediaFiles = []
  const add = (name, file) => {
    const data = String(file?.data || '').trim()
    if (!name || !data || !file?.ext) return ''
    const filename = unique(mediaFilenameSafe(`${name}.${file.ext}`))
    mediaFiles.push({ filename, dataBase64: data })
    return filename
  }
  const frontWordFile = add(english, files.frontWord)
  const backWordFile = add(foreign, files.backWord)
  const sentences = Array.isArray(card?.non_english_sentences) ? card.non_english_sentences : []
  const sentenceAudioTags = sentences.map((_, index) => {
    const filename = add(`${foreign}_sentence_${index}`, files.sentences?.[index])
    return filename ? ` [sound:${filename}]` : ''
  })
  // The scene's clip from the video goes with the first sentence's sound (a hidden
  // <video> that players showing the scene play instead, on an answer side). Without
  // a clip, the scene's frame shows there.
  const sceneVideoFile = sentenceAudioTags[0] ? add(`${foreign}_sentence_0`, files.sceneVideo) : ''
  const scenePosterFile = sceneVideoFile ? add(`${foreign}_sentence_0`, files.scenePoster) : ''
  const sceneFrameFile = !sceneVideoFile ? add(`${foreign}_scene`, files.sceneFrame) : ''
  const sceneClipTag = sceneVideoFile
    ? `<video src="${sceneVideoFile}"${scenePosterFile ? ` poster="${scenePosterFile}"` : ''} data-kelma-scene-clip preload="none" playsinline hidden></video>`
    : sceneFrameFile ? `<br><img src="${sceneFrameFile}" data-kelma-scene-frame />` : ''
  const imageFile = add(`${stemOf(card?.english_word || 'card')}_image`, files.image)
  const imageTag = imageFile ? `<img src="${imageFile}" />` : ''
  return {
    mediaFiles,
    frontWordSound: frontWordFile ? ` <br> [sound:${frontWordFile}]` : '',
    backWordSound: backWordFile ? ` <br> [sound:${backWordFile}]` : '',
    sentenceAudioTags,
    sceneClipTag,
    imageTag,
    imageCredit: imageTag ? imageAttribution(card) : ''
  }
}

function withSceneClip(media) {
  const tags = [...(media?.sentenceAudioTags || [])]
  if (media?.sceneClipTag) tags[0] = `${tags[0] || ''}${media.sceneClipTag}`
  return tags
}

function pronunciation(card) {
  const transliteration = String(card?.transliteration || '').trim()
  const ipa = String(card?.ipa || '').trim()
  const guide = card?.dialect_primary ? String(card?.pronunciation_guide || '').trim() : ''
  const parts = [transliteration, ipa ? `[ ${ipa} ]` : ''].filter(Boolean).map(escapeHtml)
  const phonetics = parts.length
    ? '<br><span style="filter:blur(5px);cursor:pointer;transition:filter .15s;-webkit-tap-highlight-color:transparent" ' +
      `onclick="this.style.filter=this.style.filter?'':'blur(5px)'" title="Tap to reveal">${parts.join('&nbsp;&nbsp;')}</span>`
    : ''
  const guideTag = guide ? `<br><small style="color:#0891b2">Pronunciation guide: ${escapeHtml(guide)}</small>` : ''
  return `${phonetics}${guideTag}`
}

function dialect(card) {
  const word = String(card?.dialect_word || '').trim()
  const dialectName = String(card?.dialect || '').trim()
  if (!word) return ''
  const primary = Boolean(card?.dialect_primary)
  const differs = dialectWordDiffers(word, card?.non_english_word)
  const color = differs ? '#dc2626' : '#16a34a'
  const bang = differs ? '! ' : ''
  const label = primary ? 'Standard' : dialectName
  const transliteration = String(card?.dialect_transliteration || '').trim()
  const transliterationTag = transliteration
    ? ' <span style="opacity:.7;filter:blur(5px);cursor:pointer;transition:filter .15s;-webkit-tap-highlight-color:transparent" ' +
      `onclick="this.style.filter=this.style.filter?'':'blur(5px)'" title="Tap to reveal">${escapeHtml(transliteration)}</span>`
    : ''
  return `<br><br><span style="color:${color};font-weight:600">${bang}${escapeHtml(word)}</span>${transliterationTag}${label ? ` <span style="opacity:.6">(${escapeHtml(label)})</span>` : ''}`
}

function dialectMark(card) {
  if (!card?.dialect_primary) return ''
  const dialectName = String(card?.dialect || '').trim()
  return `<br><br><span style="display:inline-block;padding:1px 8px;border-radius:999px;background:#ede9fe;color:#6d28d9;font-size:.8em;font-weight:700">🗣 ${escapeHtml(dialectName || 'Dialect')}</span>`
}

function formsAndPronunciation(card) {
  const forms = Array.isArray(card?.forms) && card.forms.length
    ? `<br><br>${card.forms.map(({ form, description }) => `${escapeHtml(form)}${description ? ` (${escapeHtml(description)})` : ''}`).join('<br>')}`
    : ''
  return `${forms}${dialectMark(card)}${dialect(card)}${pronunciation(card)}`
}

const isVerbatimCard = card => card?.verbatim_card === true || card?.alphabet_review === true

export function noteFront(card, media, reverse = false) {
  const word = reverse ? card?.non_english_word : card?.english_word
  if (isVerbatimCard(card)) return `${text(word)}${reverse ? media?.backWordSound || '' : media?.frontWordSound || ''}`
  const sentences = reverse ? card?.non_english_sentences : card?.english_sentences
  const forms = reverse ? formsAndPronunciation(card) : ''
  const sound = reverse ? media?.backWordSound || '' : media?.frontWordSound || ''
  const sentenceTags = reverse ? media?.sentenceAudioTags || [] : []
  const image = !reverse && !pictureOnAnswerSide(card) && media?.imageTag ? ` ${media.imageTag}${media.imageCredit || ''}` : ''
  return `${text(word)}${sound}${image}<br><br>${textListToHtml(sentences, sentenceTags)}${forms}`
}

export function noteBack(card, media, reverse = false) {
  const word = reverse ? card?.english_word : card?.non_english_word
  if (isVerbatimCard(card)) return `${text(word)}${reverse ? media?.frontWordSound || '' : media?.backWordSound || ''}`
  const sentences = reverse ? card?.english_sentences : card?.non_english_sentences
  const forms = reverse ? '' : formsAndPronunciation(card)
  const sound = reverse ? media?.frontWordSound || '' : media?.backWordSound || ''
  const sentenceTags = reverse ? [] : withSceneClip(media)
  const image = (reverse || pictureOnAnswerSide(card)) && media?.imageTag ? ` ${media.imageTag}${media.imageCredit || ''}` : ''
  return `${text(word)}${sound}${image}<br><br>${textListToHtml(sentences, sentenceTags)}${forms}${grammarDropdown(card)}${audioAttribution(card)}`
}

/** A deck is studied both ways unless set otherwise (Alphabet decks one way), as on kelma.tech. */
export function bothSidesForDeck(videoSettings, deck) {
  const name = String(deck || '').trim()
  const row = (Array.isArray(videoSettings?.deckUploadOptions) ? videoSettings.deckUploadOptions : [])
    .find(option => String(option?.deck || option?.deckName || '').trim().toLowerCase() === name.toLowerCase())
  return row ? row.uploadBothSides !== false : !/^Alphabet\s*-\s*/i.test(name)
}

/** The card's notes: { front, reverse? } each { front, back, mediaFiles (only on the first) }. */
export function kelmaNotes(card, files = {}, { bothSides = true } = {}) {
  const media = kelmaNoteMedia(card, files)
  const notes = { front: { front: noteFront(card, media, false), back: noteBack(card, media, false), mediaFiles: media.mediaFiles, reverse: false } }
  if (bothSides) notes.reverse = { front: noteFront(card, media, true), back: noteBack(card, media, true), mediaFiles: [], reverse: true }
  return notes
}

/** Kelma's note type, for Kelma Review or Anki (AnkiConnect createModel). */
export function kelmaNoteModel(name = KELMA_NOTE_TYPE) {
  return { modelName: name, inOrderFields: ['Front', 'Back'], css: KELMA_NOTE_CSS, isCloze: false, cardTemplates: [{ Name: 'Card 1', Front: KELMA_NOTE_FRONT, Back: KELMA_NOTE_BACK }] }
}

/** A note as KelmaSync takes it (/v2/immersion/cards), in Kelma's note type, as Kelma's server sends it. */
export function kelmaSyncCard({ deck, note, tags = ['anki_ai'], createdAt = null, now = new Date() }) {
  const guid = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
  const time = Math.floor(now.getTime() / 1000)
  const field = (name, ord) => ({ name, ord, sticky: false, rtl: false, font: 'Arial', size: 20, description: '', plainText: false, collapsed: false, excludeFromSearch: false })
  return {
    deck_name: deck,
    deck_config: { collapsed: false, browserCollapsed: false, desc: '', dyn: 0, conf: 1, extendNew: 0, extendRev: 0 },
    create_deck: true,
    notetype: {
      notetype_id: KELMA_NOTE_TYPE_ID,
      name: KELMA_NOTE_TYPE,
      definition: {
        id: KELMA_NOTE_TYPE_ID, name: KELMA_NOTE_TYPE, type: 0, mod: time, usn: 0, sortf: 0, did: null,
        tmpls: [{ name: 'Card 1', ord: 0, qfmt: KELMA_NOTE_FRONT, afmt: KELMA_NOTE_BACK, bqfmt: '', bafmt: '', did: null, bfont: 'Arial', bsize: 12 }],
        flds: [field('Front', 0), field('Back', 1)],
        css: KELMA_NOTE_CSS, latexPre: '\\documentclass[12pt]{article}', latexPost: '\\end{document}', latexsvg: false, req: [[0, 'any', [0]]]
      }
    },
    note: { guid, fields: [note.front, note.back], tags: note.reverse ? [...tags, 'reverse'] : tags },
    card: {
      card_id: now.getTime() * 1000 + crypto.getRandomValues(new Uint16Array(1))[0] % 1000,
      ord: 0,
      scheduling: { type: 0, queue: 0, due: 0, ivl: 0, factor: 0, reps: 0, lapses: 0, left: 0, odue: 0, odid: 0, flags: 0, data: '{}', _crt: time },
      created_at: createdAt && Number.isFinite(Date.parse(createdAt)) ? new Date(createdAt).toISOString() : now.toISOString()
    },
    media_files: note.mediaFiles.map(file => ({ filename: file.filename, data_base64: file.dataBase64 })),
    client_modified_at: now.toISOString()
  }
}
