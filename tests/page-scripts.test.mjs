import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

// Scripts injected into pages are classic scripts: none of their mistakes
// surface until a learner opens a video, so they must at least compile.
for (const name of ['subtitle-overlay.js', 'scene-buffer.js', 'media-tap.js', 'page-words.js', 'streaming-tracks.js', 'kelma-bridge.js', 'scene-capture.js', 'stt-stream.js', 'player.js', 'page-player.js']) {
  test(`${name} compiles as a page script`, async () => {
    const source = await readFile(new URL(`../extension/${name}`, import.meta.url), 'utf8')
    assert.doesNotThrow(() => new vm.Script(source, { filename: name }))
  })
}
