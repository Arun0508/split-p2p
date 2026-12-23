import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { description, serverUrl } from './signaling'

const sdp = 'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n'

it('rejects credentials and query strings before remembering a signaling URL', () => {
  expect(serverUrl('wss://example.test/pair')).toBe('wss://example.test/pair')
  for (const url of ['https://example.test', 'ws://user:pass@example.test', 'wss://example.test/?token=a']) {
    expect(() => serverUrl(url)).toThrow()
  }
})

it('accepts the https address Wrangler prints as a meeting point', async () => {
  vi.resetModules()
  vi.stubEnv('VITE_SIGNAL_URL', 'https://tandem-signal.me.workers.dev, http://127.0.0.1:8787 ftp://bad.test')
  try {
    const { signalServers } = await import('./config')
    expect(signalServers).toEqual(['wss://tandem-signal.me.workers.dev', 'ws://127.0.0.1:8787'])
  } finally {
    vi.unstubAllEnvs()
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

async function enter(room: string) {
  const ws = new WebSocket(`${url}/r/${room}`)
  await once(ws, 'open')
  return ws
}

async function refused(path: string) {
  const ws = new WebSocket(url + path)
  const [request, response] = await once(ws, 'unexpected-response')
  request.destroy()
  return response.statusCode
}

const text = async (ws: WebSocket) => (await once(ws, 'message'))[0].toString()

it('relays text to the rest of one room only and enforces its limits', async () => {
  const room = 'r'.repeat(43), elsewhere = 'e'.repeat(43)
  const [a, b, c, d] = await Promise.all([enter(room), enter(room), enter(elsewhere), enter(elsewhere)])
  const heard = text(b)
  a.send('hello')
  expect(await heard).toBe('hello')
  // Frames arrive in order, so an echo or a leak would show up first.
  const back = text(a)
  b.send('back')
  expect(await back).toBe('back')
  const across = text(c)
  d.send('other room')
  expect(await across).toBe('other room')

  expect(await refused('/r/short')).toBe(404)
  expect(await refused(`/rooms/${room}`)).toBe(404)
  const rest = await Promise.all(Array.from({ length: 6 }, () => enter(room)))
  expect(await refused(`/r/${room}`)).toBe(429)

  a.send(Buffer.from([1, 2, 3]), { binary: true })
  expect((await once(a, 'close'))[0]).toBe(1003)
  for (const ws of [b, c, d, ...rest]) ws.close()
})