import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { byteLimit, checkUrl, kelmaPage, looksLikeMedia, MAX_RESOURCE_BYTES, rangeHeader, referrerFor } from '../extension/lib/media-policy.js'

test('only Kelma pages may ask, and never for the learner’s own network', () => {
  for (const origin of ['https://kelma.tech', 'https://www.kelma.tech', 'https://rolling.kelma.tech', 'https://kelmaimmersion.com', 'https://www.kelmaimmersion.com']) assert.equal(kelmaPage(origin), true, origin)
  for (const origin of ['https://evil.example', 'https://kelma.tech.evil.example', 'https://kelmaimmersion.com.evil.example', 'https://kelma.tech:8443', 'http://kelma.tech', 'chrome-extension://abc']) {
    assert.equal(kelmaPage(origin), false, origin)
  }
  assert.equal(checkUrl('https://cdn.example.com/a.m3u8').pattern, 'https://cdn.example.com/*')
  for (const url of [
    'http://localhost/x', 'http://127.0.0.1/x', 'http://10.1.2.3/x', 'http://192.168.0.1/x', 'http://172.20.0.1/x',
    'http://169.254.169.254/latest', 'http://100.64.0.2/x', 'http://[::1]/x', 'http://[fd00::1]/x', 'http://printer.local/x',
    'http://intranet/x', 'http://nas.home.arpa/x', 'ftp://example.com/x', 'file:///etc/passwd', 'https://user:pw@example.com/x', 'not a url'
  ]) {
    assert.equal(checkUrl(url).ok, false, url)
  }
})

test('YouTube and streaming services’ video is never downloaded; their subtitle files may be', () => {
  assert.equal(checkUrl('https://www.youtube.com/watch?v=x').code, 'youtube')
  assert.equal(checkUrl('https://rr1.googlevideo.com/videoplayback').code, 'youtube')
  assert.equal(checkUrl('https://www.netflix.com/x.mp4').code, 'streaming_service')
  assert.deepEqual(checkUrl('https://ipv4.nflxvideo.net/sub.xml', { subtitles: true }).subtitlesOnly, true)
  assert.equal(looksLikeMedia(new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0, 0, 0, 0])), true)
  assert.equal(looksLikeMedia(new TextEncoder().encode('WEBVTT\n\n00:00.000 --> 00:01.000\nHi')), false)
})

test('download limits, ranges and referrers', () => {
  assert.equal(byteLimit(10), 10)
  assert.equal(byteLimit(10e9), MAX_RESOURCE_BYTES)
  assert.equal(rangeHeader({ start: 100, length: 50 }), 'bytes=100-149')
  assert.equal(rangeHeader({ start: -1, length: 5 }), null)
  assert.equal(referrerFor('https://site.example/page#part'), 'https://site.example/page')
  assert.equal(referrerFor('javascript:alert(1)'), '')
})

test('the manifest: Kelma pages get the bridge in every frame; media sites stay optional', async () => {
  const manifest = JSON.parse(await readFile(new URL('../extension/manifest.json', import.meta.url), 'utf8'))
  const [bridge] = manifest.content_scripts
  assert.deepEqual(bridge.matches, ['https://kelma.tech/*', 'https://www.kelma.tech/*', 'https://rolling.kelma.tech/*', 'https://kelmaimmersion.com/*', 'https://www.kelmaimmersion.com/*'], 'kelma.tech and Kelma Immersion\'s own address')
  assert.deepEqual(bridge.js, ['kelma-bridge.js'])
  assert.equal(bridge.all_frames, true, 'Kelma frames inside the extension’s pages too')
  assert.deepEqual(manifest.optional_host_permissions, ['http://*/*', 'https://*/*'])
  assert.ok(!manifest.host_permissions.some(pattern => pattern.includes('*://') || /^https?:\/\/\*/.test(pattern)))
  assert.equal(manifest.browser_specific_settings.gecko.id, 'media-helper@kelma.tech', 'the Media Helper’s add-on id: its users update')
  assert.ok(manifest.version.localeCompare('1.1.14', undefined, { numeric: true }) > 0, 'above the Media Helper’s last version')
  assert.ok(manifest.description.length <= 132, 'Chrome Web Store limit')
  const site = await readFile(new URL('../extension/lib/kelma-site.js', import.meta.url), 'utf8')
  assert.match(site, /credentials: 'omit'/)
  assert.match(site, /checkUrl\(response\.url/)
})

test('PDF addresses are recognised for Kelma’s PDF view', async () => {
  const { pdfAddress } = await import('../extension/lib/page-subtitles.js')
  assert.equal(pdfAddress('https://example.com/papers/a.pdf'), true)
  assert.equal(pdfAddress('https://arxiv.org/pdf/2401.00001'), true)
  assert.equal(pdfAddress('https://example.com/a.pdf.html'), false)
  assert.equal(pdfAddress('file:///tmp/a.pdf'), false)
})
