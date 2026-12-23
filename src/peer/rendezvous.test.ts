import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { schnorr } from '@noble/curves/secp256k1.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { WebSocketServer, type WebSocket as Socket } from 'ws'
import { decrypt, digest, encrypt, random, ready } from '../crypto'
import { rendezvous } from './rendezvous'
import { nostr, type Handlers, type Opener } from './transports'

beforeAll(async () => { await ready })
afterEach(() => { vi.useRealTimers() })

const CONTEXT = 'tandem/signal/1'
const sdp = 'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n'
const code = (type: 'offer' | 'answer', who: string) => JSON.stringify({ type, sdp: `${sdp}a=who:${who}\r\n` })
const until = async (test: () => boolean) => {
  for (let i = 0; i < 200 && !test(); i++) await new Promise(r => setTimeout(r, 10))
  expect(test()).toBe(true)
}

// An in-memory meeting point that can deliver every frame twice.
function bus(duplicate = false) {
  const rooms = new Map<string, Set<Handlers>>()
  const frames: string[] = []
  const opener: Opener = (room, on) => {
    const peers = rooms.get(room) ?? new Set<Handlers>()
    rooms.set(room, peers.add(on))
    setTimeout(on.up)
    return {
      send(text) {
        frames.push(text)
        for (const peer of peers) {
          if (peer === on) continue
          setTimeout(() => peer.message(text))
          if (duplicate) setTimeout(() => peer.message(text))
        }
      },
      close: () => { peers.delete(on) },
    }
  }
  return { opener, frames }
}

function device(openers: Opener[], room: string, key: string) {
  const name = random(6)
  const d = {
    name, offers: 0, answers: 0, failed: 0, waiting: false,
    received: undefined as RTCSessionDescriptionInit | undefined,
    completed: undefined as RTCSessionDescriptionInit | undefined,
    finish: () => {},
  }
  d.finish = rendezvous({
    openers, room, key, signal: new AbortController().signal,
    waiting: () => { d.waiting = true },
    start: async offer => {
      if (!offer) return d.offers++, code('offer', name)
      d.answers++
      d.received = offer
      return code('answer', name)
    },
    complete: async answer => { d.completed = answer },
    failed: () => { d.failed++ },
  })
  return d
}

it('pairs exactly once over several meeting points that only see ciphertext', async () => {
  const first = bus(true), second = bus(true)
  const room = random(), key = random()
  const a = device([first.opener, second.opener], room, key)
  const b = device([first.opener, second.opener], room, key)
  await until(() => !!(a.completed ?? b.completed))
  await new Promise(r => setTimeout(r, 50))
  a.finish(); b.finish()
  const [offerer, answerer] = a.offers ? [a, b] : [b, a]

  expect(a.offers + b.offers).toBe(1)
  expect(a.answers + b.answers).toBe(1)
  expect(answerer.received?.sdp).toContain(`a=who:${offerer.name}`)
  expect(offerer.completed?.sdp).toContain(`a=who:${answerer.name}`)
  expect(a.waiting && b.waiting).toBe(true)
  expect(a.failed + b.failed).toBe(0)
  for (const frame of [...first.frames, ...second.frames]) {
    expect(frame).not.toMatch(/webrtc-datachannel|a=who:/)
    expect(Object.keys(JSON.parse(frame)).sort()).toEqual(['c', 'n'])
  }
})

it('ignores other keys, stale notes and notes addressed to someone else', async () => {
  const { opener } = bus()
  const room = random(), key = random()
  const outsider = device([opener], room, random())
  const heard: Record<string, unknown>[] = []
  const spy = opener(room, {
    message: text => { try { heard.push(decrypt(JSON.parse(text), key, CONTEXT) as Record<string, unknown>) } catch { /* other key */ } },
    up() {}, down() {},
  })
  const a = device([opener], room, key)
  const say = (note: object) => spy.send(JSON.stringify(encrypt(note, key, CONTEXT)))
  await until(() => heard.length === 1)
  expect(heard[0]).toMatchObject({ t: 'hello' })

  // '-' sorts first and 'z' last in base64url, so these ids sit below and above ours.
  const low = '-'.repeat(22), high = 'z'.repeat(22)
  say({ t: 'hello', from: low, at: Date.now() - 180_000 })
  say({ t: 'offer', from: low, to: random(16), code: code('offer', 'x'), at: Date.now() })
  await new Promise(r => setTimeout(r, 100))
  expect(heard).toHaveLength(1)
  say({ t: 'hello', from: low, at: Date.now() })
  await until(() => heard.length === 2)
  expect(heard[1]).toMatchObject({ t: 'hello', to: low })

  say({ t: 'hello', from: high, at: Date.now() })
  await until(() => heard.length === 3)
  expect(heard[2]).toMatchObject({ t: 'offer', to: high })
  expect(a.offers).toBe(1)
  expect(outsider.offers + outsider.answers).toBe(0)
  a.finish(); outsider.finish(); spy.close()
})

it('fails when no meeting point answers or every one drops', async () => {
  vi.useFakeTimers()
  const silent: Opener = () => ({ send() {}, close() {} })
  const quiet = device([silent], random(), random())
  vi.advanceTimersByTime(15_000)
  expect(quiet.failed).toBe(1)

  const handlers: Handlers[] = []
  const flaky: Opener = (_, on) => (handlers.push(on), { send() {}, close() {} })
  const dropped = device([flaky, flaky], random(), random())
  handlers.forEach(on => on.up())
  handlers[0].down()
  expect(dropped.failed).toBe(0)
  handlers[1].down()
  expect(dropped.failed).toBe(1)
  vi.advanceTimersByTime(60_000)
  expect(dropped.failed).toBe(1)
})

// A minimal Nostr relay that verifies event ids and Schnorr signatures and
// applies the '#x' tag filter, like public relays do.
async function relay() {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await once(server, 'listening')
  const subs = new Map<Socket, { id: string; filter: { kinds: number[]; '#x': string[] } }>()
  const events: { pubkey: string; content: string }[] = []
  let invalid = 0
  server.on('connection', ws => {
    ws.send(JSON.stringify(['AUTH', 'challenge']))
    ws.on('message', data => {
      const [type, a, b] = JSON.parse(data.toString())
      if (type === 'REQ') return void subs.set(ws, { id: a, filter: b })
      if (type !== 'EVENT') return
      const { id, pubkey, created_at, kind, tags, content, sig } = a
      const hash = sha256(new TextEncoder().encode(JSON.stringify([0, pubkey, created_at, kind, tags, content])))
      const ok = bytesToHex(hash) === id && schnorr.verify(hexToBytes(sig), hash, hexToBytes(pubkey))
      ws.send(JSON.stringify(['OK', id, ok, ok ? '' : 'invalid: bad signature']))
      if (!ok) return void invalid++
      events.push(a)
      const room = tags.find((t: string[]) => t[0] === 'x')?.[1]
      for (const [peer, sub] of subs) {
        if (sub.filter.kinds.includes(kind) && sub.filter['#x'].includes(room)) peer.send(JSON.stringify(['EVENT', sub.id, a]))
      }
    })
  })
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { url, events, invalid: () => invalid, close: () => server.close() }
}

it('pairs through Nostr relays with throwaway signed identities while one relay is down', async () => {
  const r = await relay()
  const urls = [r.url, 'ws://127.0.0.1:9']
  const room = digest(['tandem/room/2', random()]), key = random()
  const a = device([nostr(urls)], room, key)
  const b = device([nostr(urls)], room, key)
  const other = device([nostr(urls)], digest(['tandem/room/2', random()]), key)
  await until(() => !!(a.completed ?? b.completed))
  a.finish(); b.finish(); other.finish()

  expect(r.invalid()).toBe(0)
  expect(a.offers + b.offers).toBe(1)
  expect(other.offers + other.answers + other.failed).toBe(0)
  expect(new Set(r.events.map(e => e.pubkey)).size).toBe(3)
  expect(r.events.every(e => !/webrtc-datachannel|a=who:/.test(e.content))).toBe(true)
  r.close()
})
