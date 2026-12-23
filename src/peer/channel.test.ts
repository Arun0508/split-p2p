import { describe, expect, it, vi } from 'vitest'
import { bindChannel } from './channel'

function loopback() {
  const controller = new AbortController()
  const received: string[] = []
  const fault = vi.fn()
  const channel = Object.assign(new EventTarget(), {
    readyState: 'open',
    bufferedAmount: 0,
    onmessage: (_event: { data: ArrayBuffer }) => {},
    send: vi.fn((data: ArrayBuffer) => channel.onmessage({ data })),
  })
  const send = bindChannel(
    channel as unknown as RTCDataChannel, controller.signal, text => received.push(text), fault,
  )
  return { channel, send, received, fault, controller }
}

describe('ordered text transport', () => {
  it('waits for buffer capacity and preserves empty strings, BOM and split Unicode across concurrent sends', async () => {
    const { channel, send, received, fault } = loopback()
    const messages = ['\uFEFF' + '🙂'.repeat(12_000), '', 'final']
    channel.bufferedAmount = 2 ** 20
    const done = Promise.all(messages.map(send))
    await Promise.resolve()
    expect(channel.send).not.toHaveBeenCalled()
    channel.bufferedAmount = 0
    channel.dispatchEvent(new Event('bufferedamountlow'))
    await done
    expect(received).toEqual(messages)
    expect(channel.send.mock.calls.length).toBeGreaterThan(messages.length)
    expect(fault).not.toHaveBeenCalled()
  })

  it('cancels a blocked send and all queued messages when disconnected', async () => {
    const { channel, send, received, controller } = loopback()
    channel.bufferedAmount = 2 ** 20
    const done = Promise.allSettled([send('first'), send('second')])
    await Promise.resolve()
    controller.abort()
    expect((await done).map(r => r.status)).toEqual(['rejected', 'rejected'])
    expect(received).toEqual([])
  })

  it('bounds UTF-8 byte length and recovers after oversized local input', async () => {
    const { send, received } = loopback()
    await expect(send('🙂'.repeat(8 * 1024 * 1024 + 1))).rejects.toThrow(RangeError)
    await send('ok')
    expect(received).toEqual(['ok'])
  })

  it('rejects invalid inbound lengths before allocation', () => {
    const { channel, received, fault } = loopback()
    const data = new ArrayBuffer(16 * 1024)
    new DataView(data).setUint32(0, 0xffffffff)
    channel.onmessage({ data })
    expect(fault).toHaveBeenCalledOnce()
    expect(received).toEqual([])
  })
})
