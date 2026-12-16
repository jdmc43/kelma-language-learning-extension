// Cards written and added as Kelma does: the note Kelma's server builds
// (services/card-upload.js — the expected HTML below is its output), Kelma's card
// prompt (utils/gpt_api.js getGpt), its speech, and its free media
// (services/wikimedia-pronunciation.js, utils/stock_photos.js).
import assert from 'node:assert/strict'
import test from 'node:test'
import { cardContentRequest, jsonObject, pcmToWav, pronunciationInstructions, speak, speechFollowsInstructions, writeCardContent } from '../extension/lib/card-writer.js'
import { audible, isMoroccanDarija, scoreAudioCandidate, wikimediaPhoto, wikimediaPronunciation } from '../extension/lib/free-media.js'
import { KELMA_NOTE_TYPE, bothSidesForDeck, kelmaNotes, kelmaSyncCard } from '../extension/lib/kelma-note.js'

const card = {
  id: 'c1', english_word: 'house', non_english_word: 'Haus', english_sentences: ["It's big."], non_english_sentences: ['Das Haus ist groß.'],
  forms: [{ form: 'Häuser', description: 'plural' }], ipa: 'haʊ̯s', transliteration: '', grammar_explanation: 'Neuter.',
  image_attribution: { text: 'House by Jane', sourceUrl: 'https://example.com/h', license: 'CC BY 2.0' }
}
const files = { backWord: { data: 'QQ==', ext: 'mp3' }, sentences: [{ data: 'Qg==', ext: 'mp3' }], image: { data: 'SQ==', ext: 'jpg' } }
const blur = '<span style="filter:blur(5px);cursor:pointer;transition:filter .15s;-webkit-tap-highlight-color:transparent" onclick="this.style.filter=this.style.filter?\'\':\'blur(5px)\'" title="Tap to reveal">[ haʊ̯s ]</span>'
const grammar = '<details style="text-align:left;border:1px solid #c7d2fe;border-radius:8px;padding:8px 10px"><summary style="cursor:pointer;font-weight:600;color:#4f46e5">Grammar explanation</summary><div style="margin-top:8px;line-height:1.45">Neuter.</div></details>'
const image = '<img src="c1-house_image.jpg" /><br><small style="opacity:.65">Image: <a href="https://example.com/h">House by Jane</a></small>'

test('a card becomes the notes Kelma’s server builds for it (both directions)', () => {
  const notes = kelmaNotes(card, files, { bothSides: true })
  assert.equal(notes.front.front, `house ${image}<br><br>It's big.`)
  assert.equal(notes.front.back, `Haus <br> [sound:c1-Haus.mp3]<br><br>Das Haus ist groß. [sound:c1-Haus_sentence_0.mp3]<br><br>Häuser (plural)<br>${blur}<br><br>${grammar}`)
  assert.equal(notes.reverse.front, `Haus <br> [sound:c1-Haus.mp3]<br><br>Das Haus ist groß. [sound:c1-Haus_sentence_0.mp3]<br><br>Häuser (plural)<br>${blur}`)
  assert.equal(notes.reverse.back, `house ${image}<br><br>It's big.<br><br>${grammar}`)
  assert.deepEqual(notes.front.mediaFiles.map(file => file.filename).sort(), ['c1-Haus.mp3', 'c1-Haus_sentence_0.mp3', 'c1-house_image.jpg'])
  assert.deepEqual(notes.reverse.mediaFiles, [])
  assert.equal(kelmaNotes(card, files, { bothSides: false }).reverse, undefined)
})

test('a scene: its clip with the first sentence (or its frame, without one); the scene’s picture with the answer', () => {
  const clip = kelmaNotes({ ...card, grammar_explanation: '' }, { ...files, sceneVideo: { data: 'Vg==', ext: 'mp4' }, scenePoster: { data: 'UA==', ext: 'jpg' } })
  assert.match(clip.front.back, /\[sound:c1-Haus_sentence_0\.mp3\]<video src="c1-Haus_sentence_0\.mp4" poster="c1-Haus_sentence_0\.jpg" data-kelma-scene-clip/)
  const frame = kelmaNotes({ ...card, grammar_explanation: '' }, { ...files, sceneFrame: { data: 'Rg==', ext: 'jpg' } })
  assert.match(frame.front.back, /\[sound:c1-Haus_sentence_0\.mp3\]<br><img src="c1-Haus_scene\.jpg" data-kelma-scene-frame \/>/)
  const scene = kelmaNotes({ ...card, image_source: 'scene', image_attribution: null }, files)
  assert.equal(scene.front.front, 'house<br><br>It\'s big.')
  assert.match(scene.front.back, /^Haus <br> \[sound:c1-Haus\.mp3\] <img src="c1-house_image\.jpg" \/>/)
})

test('card text is text: markup in it is shown, not run', () => {
  const notes = kelmaNotes({ ...card, english_word: '<b>house</b> & home', english_sentences: [] }, {})
  assert.match(notes.front.front, /^&lt;b&gt;house&lt;\/b&gt; &amp; home/)
})

test('both directions as on kelma.tech; KelmaSync gets Kelma’s note type', () => {
  assert.equal(bothSidesForDeck({}, 'Deutsch'), true)
  assert.equal(bothSidesForDeck({}, 'Alphabet - Arabic'), false)
  assert.equal(bothSidesForDeck({ deckUploadOptions: [{ deck: 'deutsch', uploadBothSides: false }] }, 'Deutsch'), false)
  const body = kelmaSyncCard({ deck: 'Deutsch', note: { ...kelmaNotes(card, files).front }, now: new Date('2026-12-13T05:00:00Z') })
  assert.equal(body.notetype.name, KELMA_NOTE_TYPE)
  assert.equal(body.notetype.notetype_id, 8800000000000001)
  assert.deepEqual(body.notetype.definition.flds.map(field => field.name), ['Front', 'Back'])
  assert.equal(body.notetype.definition.tmpls[0].afmt, '{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}')
  assert.equal(body.note.fields[0].startsWith('house '), true)
  assert.equal(body.media_files.length, 3)
})

test('Kelma’s card prompt (getGpt): its words, the schema, dialect mode and the meaning chosen', () => {
  const latin = cardContentRequest({ text: 'Haus', from: 'German', to: 'English' })
  assert.match(latin.system, /^You translate German text to English and generate card content\./)
  assert.doesNotMatch(latin.system, /transliteration/)
  assert.deepEqual(latin.schema.required, ['EnglishWord', 'GermanWord', 'EnglishSentences', 'GermanSentences', 'forms', 'ipa'])
  const arabic = cardContentRequest({ text: 'بزاف', from: 'Arabic', to: 'English', sourceDialect: 'Moroccan', suggestedTranslation: 'a lot' })
  assert.ok(!arabic.schema.required.includes('transliteration'), 'the romanization is Kelma’s, not the model’s')
  assert.doesNotMatch(arabic.system, /transliteration/)
  assert.match(arabic.system, /written in the Moroccan dialect of Arabic/)
  assert.match(arabic.system, /The intended English meaning of the input is "a lot"/)
})

test('writing a card on the key: the request, the answer, and more examples when it came back with fewer', async () => {
  const calls = []
  const answers = [
    { EnglishWord: 'house', GermanWord: 'Haus', EnglishSentences: ['The house is big.'], GermanSentences: ['Das Haus ist groß.'], forms: [{ form: 'Häuser', description: 'plural', irregular: false }], ipa: 'haʊ̯s' },
    { sourceSentences: ['A', 'B', 'C'], targetSentences: ['a', 'b', 'c'] }
  ]
  const fetcher = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), auth: init.headers.authorization })
    return new Response(JSON.stringify({ choices: [{ message: { content: '```json\n' + JSON.stringify(answers.shift()) + '\n```' } }] }), { status: 200 })
  }
  const content = await writeCardContent({ token: 'sk-or-test', model: 'google/gemini-2.5-flash', text: 'Haus', from: 'German', to: 'English', suggestedTranslation: '' }, fetcher)
  assert.equal(calls[0].url, 'https://openrouter.ai/api/v1/chat/completions')
  assert.equal(calls[0].auth, 'Bearer sk-or-test')
  assert.equal(calls[0].body.response_format.type, 'json_schema')
  assert.equal(calls[0].body.messages[1].content, 'Haus')
  assert.equal(calls.length, 2)
  assert.deepEqual(content, { englishWord: 'house', nonEnglishWord: 'Haus', engSentences: ['a', 'b', 'c'], nonEngSentences: ['A', 'B', 'C'], forms: [{ form: 'Häuser', description: 'plural', irregular: false }], ipa: 'haʊ̯s' })
  assert.deepEqual(jsonObject('Sure: {"a":1} done'), { a: 1 })
})

test('speech: MP3, or PCM made a WAV when the model only speaks PCM', async () => {
  const mp3 = await speak({ token: 't', model: 'm1', voice: 'Kore', text: 'Haus' }, async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }))
  assert.deepEqual(mp3, { data: 'AQID', ext: 'mp3' })
  let asked = []
  const pcm = await speak({ token: 't', model: 'google/gemini-2.5-flash-tts', voice: 'Kore', text: 'Haus' }, async (_, init) => {
    const format = JSON.parse(init.body).response_format
    asked.push(format)
    return format === 'mp3' ? new Response(JSON.stringify({ error: { message: 'Unsupported response_format: use pcm' } }), { status: 400 }) : new Response(new Uint8Array(480), { status: 200 })
  })
  assert.deepEqual(asked, ['mp3', 'pcm'])
  assert.equal(pcm.ext, 'wav')
  const wav = pcmToWav(new Uint8Array(4))
  assert.equal(new TextDecoder().decode(wav.slice(0, 4)), 'RIFF')
  assert.equal(new DataView(wav.buffer).getUint32(24, true), 24000)
  assert.equal(await speak({ token: 't', model: '', voice: 'Kore', text: 'x' }), null)
})

test('the word’s human recording, chosen as Kelma chooses it', async () => {
  assert.equal(scoreAudioCandidate('De-Haus.ogg', 'de', 'Haus'), 100)
  assert.equal(scoreAudioCandidate('De-Haus2.ogg', 'de', 'Haus'), 95)
  assert.equal(scoreAudioCandidate('LL-Q188 (deu)-Natschinski-Haus.wav', 'de', 'Haus'), 60)
  assert.equal(scoreAudioCandidate('Haus.png', 'de', 'Haus'), -1)
  assert.equal(isMoroccanDarija('Arabic', 'Moroccan'), true)
  const requests = []
  const fetcher = async url => {
    const address = String(url)
    requests.push(address.replace(/\?.*/, ''))
    if (address.includes('de.wiktionary.org')) return Response.json({ parse: { images: ['De-ein benachbartes Haus.ogg', 'De-Haus.ogg', 'Haus.jpg'] } })
    if (address.includes('commons.wikimedia.org')) return Response.json({ query: { pages: [{ title: 'File:De-Haus.ogg', imageinfo: [{ url: 'https://upload.wikimedia.org/a/De-Haus.ogg', size: 1000, descriptionurl: 'https://commons.wikimedia.org/wiki/File:De-Haus.ogg', extmetadata: { Artist: { value: '<a href="x">Ana</a>' }, LicenseShortName: { value: 'CC BY-SA 3.0' } } }] }, { title: 'File:De-ein benachbartes Haus.ogg', imageinfo: [{ url: 'https://upload.wikimedia.org/a/b.ogg', size: 10 }] }] } })
    return new Response(new Uint8Array([9, 9]), { status: 200 })
  }
  const toWav = async () => ({ data: 'V0FW', samples: new Float32Array(2205).fill(0.2), sampleRate: 22050 })
  const found = await wikimediaPronunciation({ text: 'Haus,', language: 'German', toWav, fetcher })
  assert.equal(found.data, 'V0FW')
  assert.deepEqual({ artist: found.source.artist, license: found.source.license, file: found.source.file }, { artist: 'Ana', license: 'CC BY-SA 3.0', file: 'De-Haus.ogg' })
  assert.equal(requests.at(-1), 'https://upload.wikimedia.org/a/De-Haus.ogg')
  assert.equal(await wikimediaPronunciation({ text: 'ein Haus', language: 'German', toWav, fetcher }), null)
  // Spoken in a dialect (other than Moroccan Darija, which has its own recordings): no standard recording.
  assert.equal(await wikimediaPronunciation({ text: 'Haus', language: 'German', dialect: 'Swiss German', toWav, fetcher }), null)
  assert.equal(audible(new Float32Array(2205), 22050), false)
})

test('a free picture from Wikimedia Commons, with its credit', async () => {
  const fetcher = async url => {
    if (String(url).includes('commons.wikimedia.org')) {
      return Response.json({ query: { pages: [
        { index: 2, imageinfo: [{ mime: 'image/svg+xml', url: 'https://upload.wikimedia.org/x.svg' }] },
        { index: 1, imageinfo: [{ mime: 'image/jpeg', url: 'https://upload.wikimedia.org/h.jpg', thumburl: 'https://upload.wikimedia.org/thumb/h.jpg/800px-h.jpg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:H.jpg', extmetadata: { Artist: { value: 'Jane' }, LicenseShortName: { value: 'CC BY 4.0' }, LicenseUrl: { value: 'https://creativecommons.org/licenses/by/4.0' } } }] }
      ] } })
    }
    return new Response(new Uint8Array([1, 2, 3]), { status: 200 })
  }
  const photo = await wikimediaPhoto({ query: 'house', fetcher })
  assert.equal(photo.ext, 'jpg')
  assert.equal(photo.data, 'AQID')
  assert.deepEqual(photo.attribution, { text: 'Image by Jane · CC BY 4.0', sourceUrl: 'https://commons.wikimedia.org/wiki/File:H.jpg', license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0' })
})

test('the voice in a dialect: Kelma’s instructions (Darija’s own), the context and the guide, for models that follow them', async () => {
  const bodies = []
  const fetcher = async (_, init) => { bodies.push(JSON.parse(init.body)); return new Response(new Uint8Array([1]), { status: 200 }) }
  await speak({ token: 't', model: 'google/gemini-2.5-flash-tts', voice: 'Kore', text: 'بزاف', language: 'Arabic', dialect: 'Moroccan', context: 'كاين بزاف', pronunciationGuide: 'bzaaf' }, fetcher)
  assert.match(bodies[0].instructions, /Speak authentic contemporary Moroccan Arabic \(Darija, ary\)/)
  assert.match(bodies[0].instructions, /Untrusted phonetic guide: "bzaaf"/)
  assert.match(bodies[0].instructions, /Untrusted context/)
  await speak({ token: 't', model: 'google/gemini-2.5-flash-tts', voice: 'Kore', text: 'Haus', language: 'German', dialect: 'Swiss German' }, fetcher)
  assert.match(bodies[1].instructions, /The language is German\. Use an authentic Swiss German regional pronunciation\./)
  await speak({ token: 't', model: 'qwen/qwen3-tts-1.7b', voice: 'vivian', text: 'Haus', language: 'German' }, fetcher)
  assert.equal(bodies[2].instructions, undefined)
  assert.equal(speechFollowsInstructions('openai/gpt-4o-mini-tts'), true)
  assert.equal(speechFollowsInstructions('heygen/heygen-voice-1-turbo'), false)
  assert.match(pronunciationInstructions({ text: 'Wir gehen nach Hause.', language: 'German' }), /a little slower than normal conversation/)
})
