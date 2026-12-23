import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { description, serverUrl } from './signaling'

const sdp = 'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n'

it('rejects credentials and query strings before remembering a signaling URL', () => {
  expect(serverUrl('wss://example.test/pair')).toBe('wss://example.test/pair')
  for (const url of ['https://example.test', 'ws://user:pass@example.test', 'wss://example.test/?token=a']) {
    expect(() => serverUrl(url)).toThrow()
  }
})

it('only accepts the expected data-channel description', () => {
  const offer = JSON.stringify({ type: 'offer', sdp })
  expect(description(offer, 'offer')).toEqual({ type: 'offer', sdp })
  expect(() => description(offer, 'answer')).toThrow()
  expect(() => description(offer.replace('application', 'audio'), 'offer')).toThrow()
})

let helper: ReturnType<typeof spawn>
let url: string
beforeAll(async () => {
  helper = spawn(process.execPath, ['server/signal.mjs'], {
    env: { ...process.env, PORT: '0', HOST: '127.0.0.1', SIGNAL_ORIGIN: '' },
  })
  const [ready] = await once(helper.stdout!, 'data')
  url = `ws://127.0.0.1:${ready.toString().match(/\d+/)[0]}`
})
afterAll(() => { helper?.kill() })

async function join(room: string) {
  const ws = new WebSocket(url)
  await once(ws, 'open')
  ws.send(JSON.stringify({ type: 'join', room }))
  return ws
}

async function message(ws: WebSocket) {
  const [frame] = await once(ws, 'message')
  return JSON.parse(frame.toString())
}

it('isolates a pair, forwards a single exchange, releases the room, and rejects non-signaling data', async () => {
  const first = await join('shared')
  expect(await message(first)).toEqual({ type: 'waiting' })
  const start = message(first)
  const second = await join('shared')
  expect(await message(second)).toEqual({ type: 'waiting' })
  expect(await start).toEqual({ type: 'start' })
  const third = await join('shared')
  expect((await once(third, 'close'))[0]).toBe(1013)

  const offer = { type: 'offer', sdp }
  const answer = { type: 'answer', sdp }
  first.send(JSON.stringify(offer))
  expect(await message(second)).toEqual(offer)
  const closed = once(first, 'close')
  second.send(JSON.stringify(answer))
  expect(await message(first)).toEqual(answer)
  expect((await closed)[0]).toBe(1000)

  const next = await join('shared')
  expect(await message(next)).toEqual({ type: 'waiting' })
  next.send(JSON.stringify({ type: 'data', text: 'unexpected' }))
  expect((await once(next, 'close'))[0]).toBe(1008)
})
