import sodium from 'libsodium-wrappers-sumo'
import { canonicalize } from 'json-canonicalize'
import { z } from 'zod'
import type { Device, Identity } from './model'

export const ready = sodium.ready
export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}
const variant = () => sodium.base64_variants.URLSAFE_NO_PADDING
export const enc = (b: Uint8Array) => sodium.to_base64(b,variant())
export const dec = (s: string) => sodium.from_base64(s,variant())
export const random = (size = 32) => enc(sodium.randombytes_buf(size))
const bytes = (value: unknown) => sodium.from_string(canonicalize(value))
export const digest = (value: unknown) => enc(sodium.crypto_generichash(32,bytes(value),null))
export const sign = (value: unknown, secret: string) => enc(sodium.crypto_sign_detached(bytes(value),dec(secret)))
export function verify(value: unknown, signature: string, key: string) {
  check(sodium.crypto_sign_verify_detached(dec(signature), bytes(value),dec(key)), 'Invalid signature')
}
export const seal = (value: unknown, recipient: string) => enc(sodium.crypto_box_seal(bytes(value),dec(recipient)))
export function unseal(cipher: string, me: Identity): unknown {
  return JSON.parse(sodium.to_string(sodium.crypto_box_seal_open(dec(cipher),dec(me.device.box),dec(me.boxSecret))))
}
export function encrypt(value: unknown, key: string, context: string) {
  const n = sodium.randombytes_buf(24)
  return { n:enc(n), c:enc(sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(bytes(value),context,null,n,dec(key))) }
}
export const cipherSchema = z.strictObject({n:z.string().length(32),c:z.string().min(22)})
export function decrypt(cipher: unknown,key:string,context:string):unknown {
  const {n,c} = cipherSchema.parse(cipher)
  return JSON.parse(sodium.to_string(sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null,dec(c),context,dec(n),dec(key))))
}
export const id = z.string().regex(/^[a-zA-Z0-9_-]{43}$/)
export const signature = z.string().regex(/^[a-zA-Z0-9_-]{86}$/)
export const deviceSchema = z.strictObject({
  id, name:z.string().trim().min(1).max(50), avatar:z.string().max(12), label:z.string().trim().min(1).max(50),
  sign:id, root:id, box:id, cert:signature
})
export function validateDevice(input:unknown): Device {
  const device = deviceSchema.parse(input)
  const {cert,...fields} = device
  check(fields.id===digest(['tandem/user/1',fields.root]),'Incorrect identity fingerprint')
  verify(['tandem/device/1',fields],cert,fields.root)
  return device
}
export function identity(name:string,avatar:string,label:string,rootSecret?:string): Identity {
  const root = rootSecret ? dec(rootSecret) : sodium.crypto_sign_keypair().privateKey
  const pub = enc(sodium.crypto_sign_ed25519_sk_to_pk(root))
  const sk=sodium.crypto_sign_keypair(), box=sodium.crypto_box_keypair()
  const fields={name:name.trim(),avatar,label:label.trim(),id:digest(['tandem/user/1',pub]),root:pub,sign:enc(sk.publicKey),box:enc(box.publicKey)}
  const device=validateDevice({...fields,cert:sign(['tandem/device/1',fields],enc(root))})
  return {device,rootSecret:enc(root),signSecret:enc(sk.privateKey),boxSecret:enc(box.privateKey)}
}
export function validateIdentity(raw:unknown):Identity {
  const data=z.strictObject({device:deviceSchema,rootSecret:signature,signSecret:signature,boxSecret:id}).parse(raw)
  const dev=validateDevice(data.device)
  const nonce=random()
  verify(nonce,sign(nonce,data.signSecret),dev.sign)
  verify(nonce,sign(nonce,data.rootSecret),dev.root)
  check(unseal(seal(nonce,dev.box),data)===nonce,'Invalid encryption key')
  return data
}
