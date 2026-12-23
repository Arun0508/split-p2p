const LIMIT = 32 * 1024 * 1024
const HEADER = 4
const FRAME = 16 * 1024
const HIGH_WATER = 512 * 1024

function drain(channel: RTCDataChannel, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const finish = () => {
      clearTimeout(timeout)
      signal.removeEventListener('abort', finish)
      channel.removeEventListener('bufferedamountlow', finish)
      if (signal.aborted || channel.readyState !== 'open' || channel.bufferedAmount > HIGH_WATER) {
        reject(new Error('Transfer interrupted.'))
      } else resolve()
    }
    const timeout = setTimeout(finish, 30_000)
    signal.addEventListener('abort', finish, { once: true })
    channel.addEventListener('bufferedamountlow', finish, { once: true })
  })
}

// On the reliable, ordered channel each header counts bytes still to come,
// including this frame's payload. No interleaving, even across concurrent sends.
export function bindChannel(
  channel: RTCDataChannel,
  signal: AbortSignal,
  onData: (text: string) => void,
  onFault: () => void,
) {
  channel.binaryType = 'arraybuffer'
  channel.bufferedAmountLowThreshold = HIGH_WATER / 4
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  let incoming: Uint8Array | undefined
  let offset = 0
  channel.onmessage = ({ data }) => {
    if (signal.aborted) return
    if (!(data instanceof ArrayBuffer) || data.byteLength < HEADER || data.byteLength > FRAME) {
      return onFault()
    }
    const remaining = new DataView(data).getUint32(0)
    const payload = new Uint8Array(data, HEADER)
    if (
      remaining > LIMIT ||
      payload.length !== Math.min(remaining, FRAME - HEADER) ||
      (incoming && incoming.length - offset !== remaining)
    ) return onFault()
    incoming ??= new Uint8Array(remaining)
    incoming.set(payload, offset)
    offset += payload.length
    if (offset !== incoming.length) return
    let text: string
    try {
      text = decoder.decode(incoming)
    } catch {
      return onFault()
    }
    incoming = undefined
    offset = 0
    onData(text)
  }

  let tail = Promise.resolve()
  return (text: string) => {
    const next = tail.then(async () => {
      signal.throwIfAborted()
      const bytes = text.length <= LIMIT ? new TextEncoder().encode(text) : null
      if (!bytes || bytes.length > LIMIT) throw new RangeError('Message exceeds 32 MiB.')
      try {
        let sent = 0
        do {
          if (channel.bufferedAmount > HIGH_WATER) await drain(channel, signal)
          signal.throwIfAborted()
          const chunk = bytes.subarray(sent, sent + FRAME - HEADER)
          const frame = new ArrayBuffer(HEADER + chunk.length)
          new DataView(frame).setUint32(0, bytes.length - sent)
          new Uint8Array(frame, HEADER).set(chunk)
          channel.send(frame)
          sent += chunk.length
        } while (sent < bytes.length)
      } catch {
        // A partial message cannot be resumed on this channel.
        if (!signal.aborted) onFault()
        throw new Error('Transfer interrupted.')
      }
    })
    tail = next.catch(() => {})
    return next
  }
}
