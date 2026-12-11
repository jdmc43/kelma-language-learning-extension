import assert from 'node:assert/strict'
import test from 'node:test'
import * as detect from '../extension/lib/detect.js'

// From Kelma Media Helper's tests (media-detect.test.mjs): the same detection.
test('URLs are classified by extension and query hints', () => {
  const cases = {
    'https://cdn.example/v/master.m3u8?token=1': 'hls',
    'https://cdn.example/play?id=4&format=m3u8': 'hls',
    'https://cdn.example/v/manifest.mpd': 'dash',
    'https://cdn.example/v/seg-00001.ts': 'segment',
    'https://cdn.example/v/chunk.m4s': 'segment',
    'https://cdn.example/a/movie.MP4': 'video',
    'https://cdn.example/a/song.mp3?x=1': 'audio',
    'https://cdn.example/subs/de.vtt': 'subtitles',
    'https://cdn.example/page.html': null,
    'blob:https://site.example/123': null,
    'data:video/mp4;base64,AAAA': null
  }
  for (const [url, kind] of Object.entries(cases)) assert.equal(detect.classifyUrl(url), kind, url)
  assert.equal(detect.youtubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3'), 'dQw4w9WgXcQ')
  assert.equal(detect.youtubeId('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0'), 'dQw4w9WgXcQ')
  assert.equal(detect.youtubeId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ')
  assert.equal(detect.youtubeId('https://example.com/watch?v=dQw4w9WgXcQ'), '')
  assert.equal(detect.platformFor('https://www.netflix.com/watch/1').policy, 'streaming')
  assert.equal(detect.platformFor('https://player.vimeo.com/video/1').policy, 'platform')
  assert.equal(detect.platformFor('https://anime.example/ep1'), null)
})

const frame = overrides => ({ pageUrl: 'https://anime.example/watch/ep-1', title: 'Episode 1', lang: 'de', top: true, resources: [], media: [], links: [], iframes: [], meta: [], players: [], ...overrides })

test('a streaming page shows its master playlist once, with the player’s duration and subtitles', () => {
  const summary = detect.summarize([frame({
    resources: [
      { url: 'https://anime.example/app.js', start: 10 },
      { url: 'https://cdn.example/v/42/master.m3u8', start: 100 },
      { url: 'https://cdn.example/v/42/720p/index.m3u8', start: 140 },
      { url: 'https://cdn.example/v/42/audio/de.m3u8', start: 141 },
      { url: 'https://cdn.example/v/42/720p/seg-1.ts', start: 200 },
      { url: 'https://cdn.example/subs/42-de.vtt', start: 150 }
    ],
    media: [{ tag: 'video', src: 'blob:https://anime.example/x', sources: [], tracks: [{ url: 'https://cdn.example/subs/42-de.vtt', kind: 'subtitles', label: 'Deutsch', lang: 'de' }], duration: 1420.5, live: false, width: 1280, height: 720, area: 900000, protected: false }]
  })])
  assert.equal(summary.candidates.length, 1)
  const [stream] = summary.candidates
  assert.equal(stream.kind, 'hls')
  assert.equal(stream.url, 'https://cdn.example/v/42/master.m3u8')
  assert.equal(stream.alternates, 2)
  assert.equal(stream.duration, 1420.5)
  assert.equal(stream.height, 720)
  assert.equal(stream.referrer, 'https://anime.example/watch/ep-1')
  assert.equal(stream.blocked, '')
  assert.deepEqual(summary.subtitles, [{ url: 'https://cdn.example/subs/42-de.vtt', label: 'Deutsch', lang: 'de' }], 'the loaded file gets the <track> name')
  assert.equal(summary.page.title, 'Episode 1')
})

test('two different videos on the same server stay separate; files, links, tracks and players are found', () => {
  const summary = detect.summarize([frame({
    resources: [
      { url: 'https://cdn.example/v/1/master.m3u8', start: 100 },
      { url: 'https://cdn.example/v/2/master.m3u8', start: 300 },
      { url: 'https://cdn.example/a/podcast.mp3', start: 400, size: 5_000_000 }
    ],
    media: [{ tag: 'video', src: 'https://files.example/clip.mp4', sources: [{ url: 'https://files.example/clip.webm', type: 'video/webm' }], tracks: [{ url: 'https://files.example/clip.en.vtt', kind: 'subtitles', label: 'English', lang: 'en' }, { url: 'https://files.example/chapters.vtt', kind: 'chapters', label: '', lang: '' }], duration: 30, live: false, width: 640, height: 360, area: 1, protected: false }],
    links: [{ url: 'https://files.example/lesson-3.mp3', text: 'Lesson 3 (MP3)' }],
    players: [{ player: 'jwplayer', title: 'Talk', sources: ['https://jw.example/talk.m3u8'], tracks: [{ url: 'https://jw.example/talk-es.vtt', label: 'Español', lang: 'es' }] }]
  })])
  const urls = summary.candidates.map(item => item.url)
  assert.ok(urls.includes('https://cdn.example/v/1/master.m3u8'))
  assert.ok(urls.includes('https://cdn.example/v/2/master.m3u8'))
  assert.ok(urls.includes('https://files.example/clip.mp4'))
  assert.ok(urls.includes('https://files.example/clip.webm'))
  assert.ok(urls.includes('https://files.example/lesson-3.mp3'))
  assert.ok(urls.includes('https://jw.example/talk.m3u8'))
  assert.equal(summary.candidates.find(item => item.url.endsWith('lesson-3.mp3')).label, 'Lesson 3 (MP3)')
  assert.equal(summary.candidates.find(item => item.url.endsWith('podcast.mp3')).kind, 'audio')
  assert.deepEqual(summary.subtitles.map(track => track.lang), ['en', 'es'], 'chapters are not subtitles')
  // Streams first, then files, then audio.
  assert.equal(summary.candidates[0].kind, 'hls')
  assert.equal(summary.candidates.at(-1).kind, 'audio')
})

test('protected, live, DASH and platform media are listed but cannot be saved', () => {
  const drm = detect.summarize([frame({
    resources: [{ url: 'https://cdn.example/v/9/master.m3u8', start: 1 }],
    media: [{ tag: 'video', src: 'blob:x', sources: [], tracks: [], duration: 100, live: false, width: 1, height: 1, area: 1, protected: true }]
  })])
  assert.equal(drm.candidates[0].blocked, 'protected')
  const live = detect.summarize([frame({
    resources: [{ url: 'https://cdn.example/live/master.m3u8', start: 1 }],
    media: [{ tag: 'video', src: 'blob:x', sources: [], tracks: [], duration: null, live: true, width: 1, height: 1, area: 1, protected: false }]
  })])
  assert.equal(live.candidates[0].blocked, 'live')
  const dash = detect.summarize([frame({ resources: [{ url: 'https://cdn.example/v/manifest.mpd', start: 1 }] })])
  assert.equal(dash.candidates[0].blocked, 'dash')
  const vimeo = detect.summarize([frame({ pageUrl: 'https://vimeo.com/123', resources: [{ url: 'https://vod.vimeocdn.com/a/master.m3u8', start: 1 }] })])
  assert.equal(vimeo.platform.name, 'Vimeo')
  assert.deepEqual(vimeo.candidates, [], 'platform pages only show their notice')
  const vimeoCdn = detect.summarize([frame({ resources: [{ url: 'https://vod.vimeocdn.com/a/master.m3u8', start: 1 }] })])
  assert.equal(vimeoCdn.candidates[0].blocked, 'platform', 'a platform stream on another site is listed as not saved')
  assert.equal(detect.classifyUrl('https://upload.wikimedia.org/a/Folgers.ogv'), 'video')
  const netflix = detect.summarize([frame({ pageUrl: 'https://www.netflix.com/watch/1', resources: [] })])
  assert.equal(netflix.platform.policy, 'streaming')
})

test('YouTube pages and embeds become link imports; YouTube media servers never appear', () => {
  const watch = detect.summarize([frame({
    pageUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=x', title: 'Never Gonna Give You Up - YouTube',
    resources: [{ url: 'https://rr1---sn-x.googlevideo.com/videoplayback?mime=video%2Fmp4&x.mp4', start: 5 }]
  })])
  assert.deepEqual(watch.candidates.map(item => [item.kind, item.url, item.label]), [['youtube', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'Never Gonna Give You Up']])
  const embed = detect.summarize([frame({ iframes: ['https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', 'https://player.example/embed/7', 'https://player.vimeo.com/video/1'] })])
  assert.equal(embed.candidates[0].kind, 'youtube')
  assert.equal(embed.candidates[0].label, 'Episode 1', 'one embed on the page: the page title')
  const titled = detect.summarize([frame({ iframes: [{ url: 'https://www.youtube.com/embed/dQw4w9WgXcQ', title: 'Rick Astley - Never Gonna Give You Up' }, { url: 'https://www.youtube.com/embed/aaaaaaaaaaa', title: 'YouTube video player' }] })])
  assert.deepEqual(titled.candidates.map(item => item.label), ['Rick Astley - Never Gonna Give You Up', 'YouTube video'])
  assert.deepEqual(embed.blockedFrames.map(item => [item.host, item.platform]), [['player.example', ''], ['player.vimeo.com', 'Vimeo']])
  // Once the embedded player's frame was scanned it is no longer listed as blocked.
  const scanned = detect.summarize([
    frame({ iframes: ['https://player.example/embed/7'] }),
    frame({ pageUrl: 'https://player.example/embed/7', top: false, resources: [{ url: 'https://cdn.example/7/index.m3u8', start: 3 }] })
  ])
  assert.deepEqual(scanned.blockedFrames, [])
  assert.equal(scanned.candidates[0].referrer, 'https://player.example/embed/7', 'the player page is the referrer for its stream')
})

test('segments without a playlist ask the learner to reload', () => {
  const summary = detect.summarize([frame({ resources: [{ url: 'https://cdn.example/v/seg-1.ts', start: 1 }] })])
  assert.deepEqual(summary.candidates, [])
  assert.deepEqual(summary.hints, ['segments_only'])
})

test('links to the page itself, wiki pages and older file versions are not listed', () => {
  const page = 'https://commons.wikimedia.org/wiki/File:Folgers.ogv'
  const summary = detect.summarize([frame({
    pageUrl: page,
    links: [
      { url: `${page}#Summary`, text: 'Summary' },
      { url: 'https://commons.wikimedia.org/wiki/File_talk:Folgers.ogv', text: 'Discussion' },
      { url: 'https://commons.wikimedia.org/w/index.php?title=File:Folgers.ogv&action=history', text: 'History' },
      { url: 'https://upload.wikimedia.org/wikipedia/commons/2/24/Folgers.ogv', text: 'Original file' },
      { url: 'https://upload.wikimedia.org/wikipedia/commons/archive/2/24/20100511194455!Folgers.ogv', text: '19:44, 11 May 2010' },
      { url: 'https://upload.wikimedia.org/wikipedia/commons/2/24/Folgers.ogv/Folgers.ogv.480p.vp9.webm', text: 'VP9 480P' }
    ]
  })])
  assert.deepEqual(summary.candidates.map(item => [item.url.split('/').pop(), item.label]), [
    ['Folgers.ogv', 'Original file'],
    ['Folgers.ogv.480p.vp9.webm', 'VP9 480P']
  ])
})

test('page titles lose the site name; JSON-LD player pages are not files', () => {
  assert.equal(detect.cleanTitle('File:Folgers.ogv - Wikimedia Commons'), 'File:Folgers.ogv')
  assert.equal(detect.cleanTitle('Folge 3: Im Café | Deutsch lernen mit Anna'), 'Folge 3: Im Café')
  assert.equal(detect.cleanTitle('Folge 3: Im Café'), 'Folge 3: Im Café')
  assert.equal(detect.cleanTitle('A - B'), 'A - B', 'too short to be a title plus site name')
  assert.equal(detect.cleanTitle("Episode 3 Staffel 2 von Frieren: Beyond Journey's End | AniWorld.to - Animes gratis legal online ansehen"), "Episode 3 Staffel 2 von Frieren: Beyond Journey's End")
  assert.equal(detect.cleanTitle('Folge 3 - Im Café - Deutsch mit Anna'), 'Folge 3 - Im Café')
  const summary = detect.summarize([frame({ meta: [
    { url: 'https://commons.wikimedia.org/wiki/File:Folgers.ogv?embedplayer=yes', key: 'ld:embedUrl', name: 'Folgers' },
    { url: 'https://upload.wikimedia.org/a/Folgers.ogv', key: 'ld:contentUrl', name: 'Folgers' },
    { url: 'https://www.youtube.com/embed/dQw4w9WgXcQ', key: 'ld:embedUrl', name: 'Song' }
  ] })])
  assert.deepEqual(summary.candidates.map(item => [item.kind, item.url]), [
    ['youtube', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'], ['video', 'https://upload.wikimedia.org/a/Folgers.ogv']
  ])
  assert.equal(summary.candidates[0].label, 'Song')
})

