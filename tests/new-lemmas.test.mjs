import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { createKelmaApi } from '../extension/lib/kelma-api.js'
import { newLemmaKeys } from '../extension/lib/new-lemma-keys.js'

test('the dot rule is kelma.tech’s, line for line', async () => {
  const ours = await readFile(new URL('../extension/lib/new-lemma-keys.js', import.meta.url), 'utf8')
  const site = await readFile(new URL('../../anki_ai_frontend/src/utils/newLemmaKeys.js', import.meta.url), 'utf8').catch(() => null)
  if (site === null) return // kelma.tech's repository isn't beside this one
  assert.equal(ours.slice(ours.indexOf('\n') + 1), site)
})

test('words whose lemma isn’t the learner’s get the dot, until they mark one form', () => {
  const marks = new Map(Object.entries({
    kaffee: { lemma: 'kaffee', added: false },
    kaffees: { lemma: 'kaffee', added: false },
    haus: { lemma: 'haus', added: true },
    tisch: { lemma: 'tisch', added: false }
  }))
  assert.deepEqual([...newLemmaKeys(marks, () => null)].sort(), ['kaffee', 'kaffees', 'tisch'])
  // A card just made for "Kaffee" (now New on screen) takes the dot off "Kaffees" too.
  const states = { kaffee: 'new' }
  assert.deepEqual([...newLemmaKeys(marks, key => states[key])], ['tisch'])
})

test('Kelma: the lemmas of a video’s words, and whether streaks are on', async () => {
  const calls = []
  const api = createKelmaApi('t', async (url, init) => {
    calls.push({ url, body: init.body ? JSON.parse(init.body) : null })
    if (url.includes('/progress/lemmas')) return Response.json({ lemmas: { haus: { lemma: 'haus', added: false } } })
    return Response.json({ enabled: false, streak: 3 })
  })
  assert.deepEqual(await api.lemmas('German', ['haus'], true), { haus: { lemma: 'haus', added: false } })
  assert.deepEqual(calls[0].body, { language: 'German', words: ['haus'], fresh: true })
  assert.equal(await api.streaksOn(), false)
  assert.match(calls[1].url, /\/user\/progress\?utcOffsetMinutes=-?\d+$/)
})
