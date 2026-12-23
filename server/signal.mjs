import { WebSocket, WebSocketServer } from 'ws'

// Same relay protocol as server/worker/index.js: connect to /r/<room>, and every
// text frame is forwarded verbatim to the other sockets in that room. Frames are
// encrypted by the app, so the relay never sees connection details.
const host = process.env.HOST || '127.0.0.1'
const port = Number(process.env.PORT || 8787)
const origins = (process.env.SIGNAL_ORIGIN || '').split(',').map(o => o.trim()).filter(Boolean)
const ROOM = /^\/r\/([A-Za-z0-9_-]{16,128})$/
const PEERS = 8
const LIFETIME = 10 * 60_000
const BURST = 40
const WINDOW = 60_000
const rooms = new Map()

function roomOf(url) {
  try { return ROOM.exec(new URL(url, 'http://relay').pathname)?.[1] } catch { return undefined }
}

const wss = new WebSocketServer({
  host,
  port,
  maxPayload: 16 * 1024,
  perMessageDeflate: false,
  verifyClient: ({ origin, req }, done) => {
    const room = roomOf(req.url)
    if (origins.length && !origins.includes(origin)) return done(false, 403)
    if (!room) return done(false, 404)
    if (wss.clients.size >= 512 || (!rooms.has(room) && rooms.size >= 256)) return done(false, 503)
    if ((rooms.get(room)?.size ?? 0) >= PEERS) return done(false, 429)
    done(true)
  },
})

wss.on('connection', (ws, req) => {
  const id = roomOf(req.url)
  const peers = rooms.get(id) ?? new Set()
  if (peers.size >= PEERS) return ws.close(1013)
  peers.add(ws)
  rooms.set(id, peers)
  let count = 0
  let since = Date.now()
  const expire = setTimeout(() => ws.close(1000), LIFETIME)
  ws.on('error', () => ws.terminate())
  ws.on('close', () => {
    clearTimeout(expire)
    peers.delete(ws)
    if (!peers.size && rooms.get(id) === peers) rooms.delete(id)
  })
  ws.on('message', (data, binary) => {
    if (binary) return ws.close(1003)
    const now = Date.now()
    if (now - since > WINDOW) {
      since = now
      count = 0
    }
    if (++count > BURST) return ws.close(1008)
    const text = data.toString()
    for (const peer of peers) {
      if (peer !== ws && peer.readyState === WebSocket.OPEN) peer.send(text)
    }
  })
})

wss.on('listening', () => console.log(`Signaling listening on port ${wss.address().port}`))
wss.on('error', () => {
  console.error('Cannot start signaling. Check HOST and PORT.')
  process.exitCode = 1
})
