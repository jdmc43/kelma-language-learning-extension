const encoder = new TextEncoder()
const decoder = new TextDecoder()
const version = 1
const iterations = 600_000
const context = encoder.encode('Kelma OpenRouter key vault v1')
const encode = bytes => btoa(String.fromCharCode(...bytes))
const decode = text => Uint8Array.from(atob(text), char => char.charCodeAt(0))

async function deriveKey(password, salt, usage) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', iterations, salt },
    material, { name: 'AES-GCM', length: 256 }, false, [usage]
  )
}

export async function encryptKey(secret, password) {
  if (typeof password !== 'string' || [...password].length < 12) {
    throw new Error('Choose a password with at least 12 characters. No phrase or special characters required.')
  }
  if (!secret || secret.length > 1024) throw new Error('Enter a valid-length OpenRouter key.')
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await deriveKey(password, salt, 'encrypt')
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: context }, key, encoder.encode(secret))
  return { version, salt: encode(salt), iv: encode(iv), ciphertext: encode(new Uint8Array(encrypted)) }
}

export async function decryptKey(vault, password) {
  if (vault?.version !== version) throw new Error('Unsupported key vault version.')
  try {
    const { salt, iv, ciphertext } = vault
    const key = await deriveKey(password, decode(salt), 'decrypt')
    return decoder.decode(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: decode(iv), additionalData: context }, key, decode(ciphertext)
    ))
  } catch {
    throw new Error('Could not unlock the key. Check your password.')
  }
}
