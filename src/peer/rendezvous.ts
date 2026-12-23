import { z } from 'zod'
import { decrypt, encrypt, random } from '../crypto'
import { description } from './signaling'
import type { Opener, Transport } from './transports'

const CONTEXT = 'tandem/signal/1'
const MAX_AGE = 120_000
const TICK = 6_000
const peerId = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/)
const note = z.strictObject({
  t: z.enum(['hello', 'offer', 'answer']),
  from: peerId,
  to: peerId.optional(),
  code: z.string().max(12_000).optional(),
  at: z.number(),
})
type Note = z.infer<typeof note>

export type Rendezvous = {
  openers: Opener[]
  room: string
  key: string
  signal: AbortSignal
  waiting: () => void
  start: (offer?: RTCSessionDescriptionInit) => Promise<string>
  complete: (answer: RTCSessionDescriptionInit) => Promise<void>
  failed: () => void
}

// Finds one other device in the room over every meeting point at once.
// Everyone announces a fresh random id; when two ids meet, the lower one
// offers. Messages are encrypted with a key only room members can derive, so
// meeting points see opaque text. Returns a function that stops signaling.
export function rendezvous({ openers, room, key, signal, waiting, start, complete, failed }: Rendezvous) {
  const me = random(16)
  let stage: 'waiting' | 'busy' | 'offered' | 'answered' | 'done' = 'waiting'
  let peer = ''
  let code = ''
  let live = openers.length
  let connected = false
  let finished = false
  const greeted = new Set<string>()
  const transports: Transport[] = []

  const finish = () => {
    if (finished) return
    finished = true
    clearInterval(heartbeat)
    clearTimeout(timeout)
    transports.forEach(t => t.close())
  }
  const fail = () => {
    if (finished || signal.aborted) return
    finish()
    failed()
  }
  const post = (n: Omit<Note, 'from' | 'at'>) => {
    if (finished || signal.aborted) return
    const text = JSON.stringify(encrypt({ ...n, from: me, at: Date.now() }, key, CONTEXT))
    for (const t of transports) t.send(text)
  }

  async function receive(text: string) {
    let n: Note
    try { n = note.parse(decrypt(JSON.parse(text), key, CONTEXT)) } catch { return }
    if (finished || signal.aborted || n.from === me || (n.to && n.to !== me) || Math.abs(Date.now() - n.at) > MAX_AGE) return
    if (n.t === 'hello') {
      if (stage === 'offered' && n.from === peer) return post({ t: 'offer', to: peer, code })
      if (stage !== 'waiting') return
      if (me < n.from) {
        stage = 'busy'
        peer = n.from
        try { code = await start() } catch { return fail() }
        if (finished || signal.aborted) return
        stage = 'offered'
        post({ t: 'offer', to: peer, code })
      } else if (!greeted.has(n.from)) {
        greeted.add(n.from)
        post({ t: 'hello', to: n.from })
      }
    } else if (n.t === 'offer' && n.to === me && n.code) {
      if (stage === 'answered' && n.from === peer) return post({ t: 'answer', to: peer, code })
      if (stage !== 'waiting') return
      let offer: RTCSessionDescriptionInit
      try { offer = description(n.code, 'offer') } catch { return }
      stage = 'busy'
      peer = n.from
      try { code = await start(offer) } catch { return fail() }
      if (finished || signal.aborted) return
      stage = 'answered'
      post({ t: 'answer', to: peer, code })
    } else if (n.t === 'answer' && n.to === me && n.code && stage === 'offered' && n.from === peer) {
      let answer: RTCSessionDescriptionInit
      try { answer = description(n.code, 'answer') } catch { return }
      stage = 'done'
      try { await complete(answer) } catch { fail() }
    }
  }

  signal.addEventListener('abort', finish, { once: true })
  const timeout = setTimeout(fail, 15_000)
  // Repeats cover meeting points that drop a message or connect late.
  const heartbeat = setInterval(() => {
    if (stage === 'waiting') post({ t: 'hello' })
    else if (stage === 'offered') post({ t: 'offer', to: peer, code })
  }, TICK)
  for (const open of openers) {
    transports.push(open(room, {
      message: text => void receive(text),
      up: () => {
        if (connected || finished) return
        connected = true
        clearTimeout(timeout)
        waiting()
      },
      down: () => { if (--live === 0) fail() },
    }))
  }
  if (!openers.length) queueMicrotask(fail)
  post({ t: 'hello' })
  return finish
}
