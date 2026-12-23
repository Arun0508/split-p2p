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
