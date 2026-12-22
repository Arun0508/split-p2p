import { WebSocket, WebSocketServer } from 'ws'

const host = process.env.HOST || '127.0.0.1'
const port = Number(process.env.PORT || 8787)
const origin = process.env.SIGNAL_ORIGIN
const rooms = new Map()

const wss = new WebSocketServer({
  host,
  port,
  maxPayload: 32 * 1024,
  perMessageDeflate: false,
  verifyClient: info => (!origin || info.origin === origin) && wss.clients.size < 256,
})

function end(room, code) {
  if (rooms.get(room.id) !== room) return
  rooms.delete(room.id)
  clearTimeout(room.timer)
  room.first.close(code)
  room.second?.close(code)
}

function send(peer, message) {
  if (peer.readyState === WebSocket.OPEN) peer.send(JSON.stringify(message))
}

wss.on('connection', ws => {
  let room
  const deadline = setTimeout(() => ws.close(1008), 10_000)
  ws.on('error', () => ws.terminate())
  ws.on('close', () => {
    clearTimeout(deadline)
    if (room) end(room, 1001)
  })
  ws.on('message', (data, binary) => {
    if (ws.readyState !== WebSocket.OPEN) return
    let msg
    try {
      if (!binary) msg = JSON.parse(data.toString())
    } catch {
      return ws.close(1008)
    }
    if (!msg || Object.keys(msg).length !== 2) return ws.close(1008)
    if (!room) {
      const id = msg.room
      if (msg.type !== 'join' || typeof id !== 'string' || !id || id.length > 512) {
        return ws.close(1008)
      }
      clearTimeout(deadline)
      const existing = rooms.get(id)
      if (existing?.second || (!existing && rooms.size >= 128)) return ws.close(1013)
      send(ws, { type: 'waiting' })
      if (!existing) {
        room = { id, first: ws }
        rooms.set(id, room)
        room.timer = setTimeout(() => end(room, 1001), 120_000)
      } else {
        room = existing
        room.second = ws
        clearTimeout(room.timer)
        room.timer = setTimeout(() => end(room, 1001), 45_000)
        send(room.first, { type: 'start' })
      }
      return
    }

    const { type, sdp } = msg
    if (!room.second || typeof sdp !== 'string' || !sdp.startsWith('v=0') ||
        !/^m=application /m.test(sdp) || /^m=(?!application )/m.test(sdp)) {
      return ws.close(1008)
    }
    if (ws === room.first && !room.offered && type === 'offer') {
      room.offered = true
      send(room.second, { type, sdp })
    } else if (ws === room.second && room.offered && type === 'answer') {
      send(room.first, { type, sdp })
      end(room, 1000)
    } else ws.close(1008)
  })
})

wss.on('listening', () => console.log(`Signaling listening on port ${wss.address().port}`))
wss.on('error', () => {
  console.error('Cannot start signaling. Check HOST and PORT.')
  process.exitCode = 1
})
