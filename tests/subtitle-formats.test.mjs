import assert from 'node:assert/strict'
import test from 'node:test'
import { joinCues, parseAnySubtitles, parseTtml, subtitleFormat, subtitlePlaylistPieces } from '../extension/lib/subtitles.js'

const TTML = `<?xml version="1.0" encoding="UTF-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" ttp:tickRate="10000000">
<body><div>
<p begin="10000000t" end="25000000t" region="r1">Das Haus<br/>ist groß &amp; alt.</p>
<p begin="00:00:04.000" end="00:00:06.000"><span style="s1">Wir gehen</span> nach Hause.</p>
<p begin="7s" dur="1500ms">Ende</p>
</div></body></tt>`

test('TTML (Netflix, Prime Video): ticks, clock times, offsets and line breaks', () => {
  assert.equal(subtitleFormat(TTML), 'ttml')
  assert.deepEqual(parseTtml(TTML), [
    { start: 1, end: 2.5, text: 'Das Haus\nist groß & alt.' },
    { start: 4, end: 6, text: 'Wir gehen nach Hause.' },
    { start: 7, end: 8.5, text: 'Ende' }
  ])
  assert.equal(parseAnySubtitles(TTML).length, 3)
  assert.equal(subtitleFormat('WEBVTT\n\n00:01.000 --> 00:02.000\nHi'), 'vtt')
  assert.equal(subtitleFormat('1\n00:00:01,000 --> 00:00:02,000\nHi'), 'srt')
  assert.equal(subtitleFormat('<html>'), null)
})

test('an HLS subtitle playlist (Disney+): its pieces, joined without repeats', () => {
  const playlist = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.0,\nseg0.vtt\n#EXTINF:6.0,\nhttps://cdn.example/seg1.vtt\n#EXT-X-ENDLIST\n'
  assert.deepEqual(subtitlePlaylistPieces(playlist, 'https://cdn.example/subs/en/index.m3u8'), ['https://cdn.example/subs/en/seg0.vtt', 'https://cdn.example/seg1.vtt'])
  assert.equal(subtitlePlaylistPieces('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nlow.m3u8', 'https://x/'), null, 'a list of streams, not subtitles')
  assert.equal(subtitlePlaylistPieces('WEBVTT', 'https://x/'), null)
  const a = { start: 5, end: 7, text: 'Hallo' }
  assert.deepEqual(joinCues([[{ start: 8, end: 9, text: 'Tschüss' }, a], [{ ...a }]]), [a, { start: 8, end: 9, text: 'Tschüss' }])
})

test('ASS / SSA: dialogue lines without styling, drawings dropped; SBV', async () => {
  const { parseAnySubtitles, subtitleFormat } = await import('../extension/lib/subtitles.js')
  const ass = `[Script Info]
Title: Folge 1

[V4+ Styles]
Format: Name, Fontname, Fontsize
Style: Default,Arial,20

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.50,0:00:03.00,Default,,0,0,0,,{\\i1}Das Haus{\\i0} ist groß,\\Nsehr groß.
Dialogue: 0,0:00:01.50,0:00:03.00,Default,,0,0,0,,{\\i1}Das Haus{\\i0} ist groß,\\Nsehr groß.
Dialogue: 0,0:00:04.00,0:00:05.00,Sign,,0,0,0,,{\\p1}m 0 0 l 100 0 100 100{\\p0}
Comment: 0,0:00:06.00,0:00:07.00,Default,,0,0,0,,not shown
Dialogue: 0,0:00:08.00,0:00:09.25,Default,,0,0,0,,Ende\\hgut`
  assert.equal(subtitleFormat(ass), 'ass')
  assert.deepEqual(parseAnySubtitles(ass), [
    { start: 1.5, end: 3, text: 'Das Haus ist groß,\nsehr groß.' },
    { start: 8, end: 9.25, text: 'Ende gut' }
  ])
  const sbv = '0:00:01.000,0:00:02.500\nHallo\n\n0:00:03.000,0:00:04.000\nWelt'
  assert.equal(subtitleFormat(sbv), 'sbv')
  assert.deepEqual(parseAnySubtitles(sbv).map(cue => cue.text), ['Hallo', 'Welt'])
})

test('notes for the hard of hearing go, and lines left empty with them', async () => {
  const { stripSoundNotes } = await import('../extension/lib/subtitles.js')
  assert.deepEqual(stripSoundNotes([
    { start: 0, end: 1, text: '[Musik]' },
    { start: 1, end: 2, text: '(lacht) Das ist gut.' },
    { start: 2, end: 3, text: '♪ La la la ♪' },
    { start: 3, end: 4, text: '- [Tür knallt]\n- Wer ist da?' },
    { start: 4, end: 5, text: '（男）行こう' }
  ]), [
    { start: 1, end: 2, text: 'Das ist gut.' },
    { start: 2, end: 3, text: 'La la la' },
    { start: 3, end: 4, text: '- Wer ist da?' },
    { start: 4, end: 5, text: '行こう' }
  ])
})

test('YouTube’s caption JSON (json3) and Bilibili’s subtitle JSON', async () => {
  const { parseAnySubtitles, subtitleFormat } = await import('../extension/lib/subtitles.js')
  const json3 = JSON.stringify({ wireMagic: 'pb3', events: [
    { tStartMs: 0, dDurationMs: 5000, id: 1, wpWinPosId: 1 },
    { tStartMs: 500, dDurationMs: 3000, segs: [{ utf8: 'Das ' }, { utf8: 'Haus', tOffsetMs: 300 }] },
    { tStartMs: 2000, dDurationMs: 3000, aAppend: 1, segs: [{ utf8: '\n' }] },
    { tStartMs: 2500, dDurationMs: 2000, segs: [{ utf8: 'ist  groß.' }] }
  ] })
  assert.equal(subtitleFormat(json3), 'json3')
  assert.deepEqual(parseAnySubtitles(json3), [{ start: 0.5, end: 2.5, text: 'Das Haus' }, { start: 2.5, end: 4.5, text: 'ist groß.' }])
  const bilibili = JSON.stringify({ font_size: 0.4, body: [{ from: 1.2, to: 3.4, location: 2, content: '你好' }, { from: 4, to: 5, content: '' }] })
  assert.equal(subtitleFormat(bilibili), 'bilibili')
  assert.deepEqual(parseAnySubtitles(bilibili), [{ start: 1.2, end: 3.4, text: '你好' }])
  assert.equal(subtitleFormat('{"hello": 1}'), null)
})
