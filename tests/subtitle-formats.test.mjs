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
