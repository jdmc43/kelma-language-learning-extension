import assert from 'node:assert/strict'
import test from 'node:test'
import { decryptKey, encryptKey } from '../extension/lib/key-vault.js'

const password = 'R8mDwYjf73kZ'
const secret = 'sk-or-fake-test-key'

test('stores only ciphertext and unlocks with an ordinary password', async () => {
  const vault = await encryptKey(secret, password)
  const stored = JSON.stringify(vault)
  assert.ok(!stored.includes(password) && !stored.includes(secret))
  assert.equal(await decryptKey(JSON.parse(stored), password), secret)
  const second = await encryptKey(secret, password)
  assert.notEqual(second.salt, vault.salt)
  assert.notEqual(second.iv, vault.iv)
})

test('rejects short PINs, wrong passwords and modified ciphertext', async () => {
  await assert.rejects(encryptKey(secret, '123456'), /at least 12/)
  const vault = await encryptKey(secret, password)
  await assert.rejects(decryptKey(vault, 'wrong-password'), /Could not unlock/)
  const altered = { ...vault, ciphertext: (vault.ciphertext[0] === 'A' ? 'B' : 'A') + vault.ciphertext.slice(1) }
  await assert.rejects(decryptKey(altered, password), /Could not unlock/)
})
