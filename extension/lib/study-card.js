const modelId = 8800000000000041
const modelName = 'Kelma Subtitle Card'

export function escapeField(text) {
  return text.replace(/[&<>"'\[\]]/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '[': '&#91;', ']': '&#93;'
  })[char]).replace(/\r?\n/g, '<br>')
}

export function createStudyCard({ deck, front, back, scene = {}, generated = {}, now = new Date() }) {
  deck = deck.trim()
  front = front.trim()
  if (!deck || !front) throw new Error('Enter a deck name and card front.')
  const guid = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
  const createdAt = now.toISOString()
  const time = Math.floor(now.getTime() / 1000)
  const media = []
  const answer = [escapeField(back.trim())]
  if (scene.image) {
    const filename = `kelma-${guid}.jpg`
    media.push({ filename, data_base64: scene.image })
    answer.push(`<img src="${filename}">`)
  }
  if (scene.audio && ['webm', 'ogg', 'wav'].includes(scene.audioExt)) {
    const filename = `kelma-${guid}.${scene.audioExt}`
    media.push({ filename, data_base64: scene.audio })
    answer.push(`[sound:${filename}]`)
  }
  for (const [kind, file] of Object.entries(generated)) {
    const image = kind === 'image'
    const extensions = image ? ['jpg', 'png', 'webp'] : ['mp3', 'wav', 'ogg', 'webm']
    if (!file?.base64 || !extensions.includes(file.ext)) continue
    const filename = `kelma-${guid}-generated-${image ? 'image' : 'speech'}.${file.ext}`
    media.push({ filename, data_base64: file.base64 })
    answer.push(image ? `<img src="${filename}">` : `[sound:${filename}]`)
    if (typeof file.attribution === 'string' && file.attribution) answer.push(escapeField(file.attribution.slice(0, 500)))
  }
  return {
    deck_name: deck,
    deck_config: { collapsed: false, browserCollapsed: false, dyn: 0, conf: 1 },
    create_deck: true,
    notetype: {
      notetype_id: modelId,
      name: modelName,
      definition: {
        id: modelId, name: modelName, type: 0, mod: time, usn: 0, sortf: 0, did: null,
        flds: ['Front', 'Back'].map((name, ord) => ({ name, ord, sticky: false, rtl: false, font: 'Arial', size: 20 })),
        tmpls: [{ name: 'Subtitle', ord: 0, qfmt: '{{Front}}', afmt: '{{FrontSide}}<hr id=answer>{{Back}}', did: null }],
        css: '.card { font: 20px sans-serif; text-align: center; } img { max-width: 100%; }',
        req: [[0, 'any', [0]]]
      }
    },
    note: { guid, fields: [escapeField(front), answer.filter(Boolean).join('<br>')], tags: ['kelma-subtitles'] },
    card: {
      card_id: now.getTime() * 1000 + crypto.getRandomValues(new Uint16Array(1))[0] % 1000,
      ord: 0,
      scheduling: { type: 0, queue: 0, due: 0, ivl: 0, factor: 0, reps: 0, lapses: 0, left: 0, odue: 0, odid: 0, flags: 0, data: '{}', _crt: time },
      created_at: createdAt
    },
    media_files: media,
    client_modified_at: createdAt
  }
}
