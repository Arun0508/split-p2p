import sodium from 'libsodium-wrappers-sumo'
import { z } from 'zod'

export const box = z.strictObject({ nonce: z.string(), ciphertext: z.string() })
const envelope = z.strictObject({
  version: z.literal(1),
  format: z.enum(['vault', 'backup']),
  salt: z.string(),
  wrapped: box,
  data: box,
})
type Box = z.infer<typeof box>
type Header = Omit<z.infer<typeof envelope>, 'data'>
type Format = Header['format']
type Context = ['key'] | ['metadata', number] | ['entry', string] | ['backup']
export type Cipher = { header: Header; key: Uint8Array }

export async function ready(password: string) {
  if (Array.from(password).length < 10) throw new Error('Use a password of at least 10 characters.')
  await sodium.ready
}

export function parseEnvelope(text: string, format: Format) {
  try {
    const result = envelope.parse(JSON.parse(text))
    if (result.format === format) return result
  } catch {
    // Never surface parser errors containing parts of the input file.
  }
  throw new Error(`Corrupt or unsupported ${format} format.`)
}

// Version 1 fixes the entire KDF/AEAD suite; files cannot supply work factors.
function derive(password: string, salt: string) {
  const bytes = sodium.from_string(password)
  try {
    return sodium.crypto_pwhash(
      sodium.crypto_aead_xchacha20poly1305_ietf_KEYBYTES,
      bytes, sodium.from_base64(salt),
      sodium.crypto_pwhash_OPSLIMIT_INTERACTIVE,
      sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE,
      sodium.crypto_pwhash_ALG_ARGON2ID13,
    )
  } finally {
    sodium.memzero(bytes)
  }
}

function aad({ version, format, salt }: Omit<Header, 'wrapped'>, context: Context) {
  return JSON.stringify(['tandem', version, format, salt, ...context])
}

function encrypt(key: Uint8Array, message: Uint8Array, context: string): Box {
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES)
  const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(message, context, null, nonce, key)
  return { nonce: sodium.to_base64(nonce), ciphertext: sodium.to_base64(ciphertext) }
}

function decrypt(key: Uint8Array, value: Box, context: string) {
  return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
    null, sodium.from_base64(value.ciphertext), context, sodium.from_base64(value.nonce), key,
  )
}

export function generate(password: string, format: Format): Cipher {
  const salt = sodium.to_base64(sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES))
  const header = { version: 1, format, salt } as const
  const key = sodium.crypto_aead_xchacha20poly1305_ietf_keygen()
  try {
    const wrappingKey = derive(password, salt)
    try {
      const wrapped = encrypt(wrappingKey, key, aad(header, ['key']))
      return { header: { ...header, wrapped }, key }
    } finally {
      sodium.memzero(wrappingKey)
    }
  } catch {
    sodium.memzero(key)
    throw new Error('Unable to encrypt data. Check available memory.')
  }
}

export function unwrap(password: string, header: Header): Cipher {
  try {
    const wrappingKey = derive(password, header.salt)
    try {
      return { header, key: decrypt(wrappingKey, header.wrapped, aad(header, ['key'])) }
    } finally {
      sodium.memzero(wrappingKey)
    }
  } catch {
    throw new Error(`Incorrect password or corrupt ${header.format}.`)
  }
}

export function seal({ header, key }: Cipher, value: unknown, context: Context) {
  const json = JSON.stringify(value)
  if (json === undefined) throw new Error('Expected JSON-serializable data.')
  const bytes = sodium.from_string(json)
  try {
    return encrypt(key, bytes, aad(header, context))
  } finally {
    sodium.memzero(bytes)
  }
}

export function open({ header, key }: Cipher, value: Box, context: Context): unknown {
  try {
    const bytes = decrypt(key, value, aad(header, context))
    try {
      return JSON.parse(sodium.to_string(bytes))
    } finally {
      sodium.memzero(bytes)
    }
  } catch {
    throw new Error(`Corrupt ${header.format}: data failed authentication or decoding.`)
  }
}
