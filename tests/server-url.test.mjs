import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_SERVER, isDefaultServer, kelmaSiteOrigin, normalizeServerUrl } from '../extension/lib/server-url.js'

test('normalizes user-typed server addresses', () => {
  assert.equal(normalizeServerUrl('sync.example.org'), 'https://sync.example.org')
  assert.equal(normalizeServerUrl('https://Sync.Example.org/'), 'https://sync.example.org')
  assert.equal(normalizeServerUrl('  https://sync.example.org:8443/sync  '), 'https://sync.example.org:8443')
  assert.equal(normalizeServerUrl('http://localhost:8787'), 'http://localhost:8787')
  assert.equal(normalizeServerUrl('http://127.0.0.1:8787/'), 'http://127.0.0.1:8787')
})

test('rejects addresses a sync server must not be', () => {
  assert.equal(normalizeServerUrl(''), null)
  assert.equal(normalizeServerUrl('http://sync.example.org'), null, 'plain http off localhost')
  assert.equal(normalizeServerUrl('ftp://sync.example.org'), null)
  assert.equal(normalizeServerUrl('https://user:pw@sync.example.org'), null, 'no embedded credentials')
  assert.equal(normalizeServerUrl('not a url'), null)
})

test('the default Kelma server unlocks the Kelma extras; others do not', () => {
  assert.equal(isDefaultServer(DEFAULT_SERVER), true)
  assert.equal(isDefaultServer('sync2.kelma.tech'), true)
  assert.equal(isDefaultServer('https://sync.example.org'), false)
  assert.equal(kelmaSiteOrigin(DEFAULT_SERVER), 'https://kelma.tech')
  assert.equal(kelmaSiteOrigin('https://sync.example.org'), null)
})
