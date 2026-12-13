import assert from 'node:assert/strict'
import test from 'node:test'
import { assBlockText, languageTag, mkvSubtitleTracks, readVint } from '../extension/lib/mkv-subtitles.js'

// A tiny Matroska file: EBML ids and sizes as the format writes them.
const size = n => { if (n < 0x7f) return [0x80 | n]; return [0x40 | (n >> 8), n & 0xff] }
const id = value => { const out = []; let v = value; while (v > 0) { out.unshift(v & 0xff); v = Math.floor(v / 256) } return out }
const el = (idValue, body) => { const bytes = typeof body === 'string' ? [...new TextEncoder().encode(body)] : body; return [...id(idValue), ...size(bytes.length), ...bytes] }
const uintEl = (idValue, n, width = 1) => el(idValue, Array.from({ length: width }, (_, i) => (n >> (8 * (width - 1 - i))) & 0xff))
const simpleBlock = (track, relative, payload) => el(0xa3, [0x80 | track, (relative >> 8) & 0xff, relative & 0xff, 0x80, ...new TextEncoder().encode(payload)])

test('a Matroska file’s text tracks: SRT and ASS, with times, language and name', async () => {
  const file = new Uint8Array([
    ...el(0x1a45dfa3, [...el(0x4282, 'matroska')]),
    ...el(0x18538067, [
      ...el(0x1549a966, uintEl(0x2ad7b1, 1_000_000, 3)),
      ...el(0x1654ae6b, [
        ...el(0xae, [...uintEl(0xd7, 1), ...uintEl(0x83, 1), ...el(0x86, 'V_VP8')]),
        ...el(0xae, [...uintEl(0xd7, 2), ...uintEl(0x83, 17), ...el(0x86, 'S_TEXT/UTF8'), ...el(0x22b59c, 'ger'), ...el(0x536e, 'Deutsch')]),
        ...el(0xae, [...uintEl(0xd7, 3), ...uintEl(0x83, 17), ...el(0x86, 'S_TEXT/ASS'), ...el(0x22b59c, 'eng'), ...uintEl(0x55aa, 1)])
      ]),
      ...el(0x1f43b675, [
        ...uintEl(0xe7, 0),
        ...simpleBlock(1, 0, 'xxxxvideo'),
        ...el(0xa0, [...simpleBlock(2, 500, 'Das Haus ist groß.').map((b, i) => (i === 0 ? 0xa1 : b)), ...uintEl(0x9b, 1300, 2)]),
        ...el(0xa0, [...simpleBlock(3, 500, '0,0,Default,,0,0,0,,{\\i1}The house{\\i0}\\Nis big.').map((b, i) => (i === 0 ? 0xa1 : b)), ...uintEl(0x9b, 1300, 2)])
      ])
    ])
  ])
  const tracks = await mkvSubtitleTracks(new Blob([file]))
  assert.deepEqual(tracks.map(({ number, codec, lang, label, forced, cues }) => ({ number, codec, lang, label, forced, cues })), [
    { number: 2, codec: 'S_TEXT/UTF8', lang: 'de', label: 'Deutsch', forced: false, cues: [{ start: 0.5, end: 1.8, text: 'Das Haus ist groß.' }] },
    { number: 3, codec: 'S_TEXT/ASS', lang: 'en', label: '', forced: true, cues: [{ start: 0.5, end: 1.8, text: 'The house\nis big.' }] }
  ])
})

test('the pieces: sizes, ASS events, language codes; not a Matroska file', async () => {
  assert.deepEqual(readVint(Uint8Array.from([0x81]), 0), { value: 1, length: 1 })
  assert.deepEqual(readVint(Uint8Array.from([0x40, 0x02]), 0), { value: 2, length: 2 })
  assert.equal(readVint(Uint8Array.from([0xff]), 0).value, -1)
  assert.equal(assBlockText('3,0,Default,,0,0,0,,Hello, world'), 'Hello, world')
  assert.equal(languageTag('jpn'), 'ja')
  assert.equal(languageTag('und'), '')
  assert.equal(languageTag('pt-BR'), 'pt-BR')
  assert.deepEqual(await mkvSubtitleTracks(new Blob([new Uint8Array([1, 2, 3, 4])])), [])
})
