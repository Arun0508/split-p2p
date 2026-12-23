import { DurableObject } from 'cloudflare:workers'

// Cloudflare version of server/signal.mjs, with the same protocol: connect a
// WebSocket to /r/<room>, and each text frame goes verbatim to the other sockets
// in that room. The app encrypts frames, so this sees only opaque text.
const ROOM = /^\/r\/([A-Za-z0-9_-]{16,128})$/
const PEERS = 8
const LIMIT = 16 * 1024
const LIFETIME = 10 * 60_000
const BURST = 40
const WINDOW = 60_000

function close(ws, code) {
  try { ws.close(code) } catch { /* Already closing. */ }
}

export default {
  async fetch(request, env) {
    const room = ROOM.exec(new URL(request.url).pathname)?.[1]
    if (!room) return new Response('Not found', { status: 404 })
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected a WebSocket', { status: 426 })
    }
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(o => o.trim()).filter(Boolean)
    if (allowed.length && !allowed.includes(request.headers.get('Origin'))) {
      return new Response('Forbidden', { status: 403 })
    }
    return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request)
  },
}

// One instance per room. Hibernation keeps idle rooms free of duration charges.
export class Room extends DurableObject {
  async fetch() {
    if (this.ctx.getWebSockets().length >= PEERS) return new Response('Room full', { status: 429 })
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server)
    const now = Date.now()
    server.serializeAttachment({ opened: now, since: now, count: 0 })
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(now + LIFETIME)
    return new Response(null, { status: 101, webSocket: client })
  }

  webSocketMessage(ws, message) {
    if (typeof message !== 'string') return close(ws, 1003)
    if (message.length > LIMIT) return close(ws, 1009)
    const state = ws.deserializeAttachment()
    const now = Date.now()
    if (now - state.since > WINDOW) {
      state.since = now
      state.count = 0
    }
    if (++state.count > BURST) return close(ws, 1008)
    ws.serializeAttachment(state)
    for (const peer of this.ctx.getWebSockets()) {
      if (peer !== ws) try { peer.send(message) } catch { /* Peer is leaving. */ }
    }
  }

  webSocketClose(ws) {
    close(ws, 1000)
  }

  webSocketError(ws) {
    close(ws, 1011)
  }

  async alarm() {
    const now = Date.now()
    let next = Infinity
    for (const ws of this.ctx.getWebSockets()) {
      const { opened } = ws.deserializeAttachment() ?? { opened: 0 }
      if (now - opened >= LIFETIME) close(ws, 1000)
      else next = Math.min(next, opened + LIFETIME)
    }
    if (next < Infinity) await this.ctx.storage.setAlarm(next)
  }
}
