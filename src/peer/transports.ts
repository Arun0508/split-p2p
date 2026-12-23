import { schnorr } from '@noble/curves/secp256k1.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, randomBytes } from '@noble/hashes/utils.js'

export type Handlers = { message: (text: string) => void; up: () => void; down: () => void }
export type Transport = { send: (text: string) => void; close: () => void }
// Joins a room on one meeting point. Messages sent before the connection opens
// are delivered once it does. `down` fires only if the transport fails, never
// after close().
export type Opener = (room: string, on: Handlers) => Transport

const LIMIT = 16 * 1024

// A relay speaking the protocol of server/signal.mjs and server/worker.
export function relayServer(base: string): Opener {
  return (room, on) => {
    const ws = new WebSocket(`${base.replace(/\/+$/, '')}/r/${room}`)
    const queue: string[] = []
    let closed = false
    ws.onopen = () => {
      on.up()
      for (const text of queue.splice(0)) ws.send(text)
    }
    ws.onmessage = ({ data }) => {
      if (!closed && typeof data === 'string' && data.length <= LIMIT) on.message(data)
    }
    ws.onclose = () => {
      if (!closed) {
        closed = true
        on.down()
      }
    }
    return {
      send(text) {
        if (ws.readyState === WebSocket.OPEN) ws.send(text)
        else if (ws.readyState === WebSocket.CONNECTING) queue.push(text)
      },
      close() {
        closed = true
        ws.close()
      },
    }
  }
}

// Public Nostr relays as a fallback meeting point. Ephemeral events (kind
// 20000-29999) are forwarded to live subscribers and never stored. Each attempt
// uses a throwaway key; the room tag and encrypted content carry no identity.
export const NOSTR_KIND = 25050

export function nostr(urls: string[]): Opener {
  return (room, on) => {
    const secret = randomBytes(32)
    const pubkey = bytesToHex(schnorr.getPublicKey(secret))
    const sub = bytesToHex(randomBytes(8))
    const open = new Set<WebSocket>()
    const seen = new Set<string>()
    const sent: string[] = []
    let pending = urls.length
    let closed = false

    function event(content: string) {
      const created_at = Math.floor(Date.now() / 1000)
      const tags = [['x', room]]
      const hash = sha256(new TextEncoder().encode(JSON.stringify([0, pubkey, created_at, NOSTR_KIND, tags, content])))
      return { id: bytesToHex(hash), pubkey, created_at, kind: NOSTR_KIND, tags, content, sig: bytesToHex(schnorr.sign(hash, secret)) }
    }

    function receive(data: unknown) {
      if (closed || typeof data !== 'string' || data.length > 4 * LIMIT) return
      let message: unknown
      try { message = JSON.parse(data) } catch { return }
      if (!Array.isArray(message) || message[0] !== 'EVENT' || message[1] !== sub) return
      const e = message[2]
      if (!e || e.kind !== NOSTR_KIND || e.pubkey === pubkey || typeof e.id !== 'string' ||
          typeof e.content !== 'string' || e.content.length > LIMIT || seen.has(e.id) ||
          !Array.isArray(e.tags) || !e.tags.some((t: unknown) => Array.isArray(t) && t[0] === 'x' && t[1] === room)) return
      seen.add(e.id)
      on.message(e.content)
    }

    for (const url of urls) {
      const ws = new WebSocket(url)
      ws.onopen = () => {
        if (closed) return ws.close()
        open.add(ws)
        ws.send(JSON.stringify(['REQ', sub, { kinds: [NOSTR_KIND], '#x': [room], limit: 0 }]))
        // Relays that connect late still get everything sent so far.
        for (const frame of sent) ws.send(frame)
        on.up()
      }
      ws.onmessage = ({ data }) => receive(data)
      ws.onclose = () => {
        open.delete(ws)
        if (--pending === 0 && !closed) {
          closed = true
          on.down()
        }
      }
    }

    return {
      send(text) {
        if (closed) return
        const frame = JSON.stringify(['EVENT', event(text)])
        sent.push(frame)
        if (sent.length > 20) sent.shift()
        for (const ws of open) ws.send(frame)
      },
      close() {
        closed = true
        for (const ws of open) ws.close()
      },
    }
  }
}
