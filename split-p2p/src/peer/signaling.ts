export function serverUrl(value: string) {
  const url = new URL(value)
  if (!['ws:', 'wss:'].includes(url.protocol) || url.username || url.password ||
      url.search || url.hash || !/^wss?:\/\//i.test(value)) {
    throw new Error('Invalid signaling URL.')
  }
  return value
}

export function description(raw: string, type: 'offer' | 'answer'): RTCSessionDescriptionInit {
  if (raw.length > 32_768) throw new Error('Pairing code too long.')
  const code = JSON.parse(raw)
  if (
    code?.type !== type ||
    typeof code.sdp !== 'string' ||
    !code.sdp.startsWith('v=0') ||
    !/^m=application /m.test(code.sdp) ||
    /^m=(?!application )/m.test(code.sdp)
  ) throw new Error('Invalid pairing code.')
  return { type, sdp: code.sdp }
}

export async function localCode(pc: RTCPeerConnection, signal: AbortSignal) {
  // Non-trickle ICE keeps every candidate in the same copyable code.
  await pc.setLocalDescription()
  signal.throwIfAborted()
  if (pc.iceGatheringState !== 'complete') {
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer)
        pc.removeEventListener('icegatheringstatechange', changed)
        signal.removeEventListener('abort', finish)
        resolve()
      }
      const changed = () => {
        if (pc.iceGatheringState === 'complete') finish()
      }
      const timer = setTimeout(finish, 10_000)
      signal.addEventListener('abort', finish, { once: true })
      pc.addEventListener('icegatheringstatechange', changed)
    })
  }
  signal.throwIfAborted()
  return JSON.stringify(pc.localDescription)
}

// The first arrival offers. The helper closes both sockets after forwarding
// the answer; an established channel never needs the helper to stay online.
export function discover(
  url: string,
  room: string,
  signal: AbortSignal,
  waiting: () => void,
  start: (offer?: RTCSessionDescriptionInit) => Promise<string>,
  complete: (answer: RTCSessionDescriptionInit) => Promise<void>,
  failed: () => void,
) {
  const ws = new WebSocket(url)
  let stage: 'joining' | 'waiting' | 'busy' | 'sent' | 'done' = 'joining'
  let timer = setTimeout(failed, 12_000)
  signal.addEventListener('abort', () => {
    clearTimeout(timer)
    ws.close()
  }, { once: true })
  ws.onopen = () => {
    if (!signal.aborted) ws.send(JSON.stringify({ type: 'join', room }))
  }
  ws.onclose = () => {
    if (!signal.aborted && stage !== 'done') failed()
  }
  ws.onmessage = async ({ data }) => {
    if (signal.aborted) return
    try {
      if (typeof data !== 'string' || data.length > 32_768) throw new Error()
      const { type } = JSON.parse(data)
      if (stage === 'joining' && type === 'waiting') {
        stage = 'waiting'
        clearTimeout(timer)
        timer = setTimeout(failed, 130_000)
        waiting()
      } else if (stage === 'waiting' && (type === 'start' || type === 'offer')) {
        clearTimeout(timer)
        stage = 'busy'
        const response = await start(type === 'offer' ? description(data, 'offer') : undefined)
        if (signal.aborted) return
        stage = type === 'offer' ? 'done' : 'sent'
        ws.send(response)
      } else if (stage === 'sent' && type === 'answer') {
        stage = 'done'
        await complete(description(data, 'answer'))
      } else failed()
    } catch {
      if (!signal.aborted) failed()
    }
  }
}
