import { bindChannel } from './channel'
import { nostrRelays, signalServers, stunServers } from './config'
import { rendezvous } from './rendezvous'
import { localCode } from './signaling'
import { nostr, relayServer, type Opener } from './transports'

type Callbacks = {
  onOpen: () => void
  onClose: () => void
  onData: (text: string) => void
  onError: (message: string) => void
}
type State = {
  phase: 'idle' | 'joining' | 'waiting' | 'retrying' | 'connecting' | 'open'
  error?: string
}
// `room` is the public meeting-point name; `key` encrypts what is said there.
export type Meeting = { room: string; key: string; iceServers?: RTCIceServer[] }

const CHANNEL = 'tandem-v1'
const UNCONFIGURED = 'No meeting point is configured for this app.'

export function meetingPoints(): Opener[] {
  return [...signalServers.map(relayServer), ...(nostrRelays.length ? [nostr(nostrRelays)] : [])]
}

export class PeerLink {
  private callbacks: Callbacks
  private openers: Opener[]
  private state: State = { phase: 'idle' }
  private listeners = new Set<() => void>()
  private controller = new AbortController()
  private pc?: RTCPeerConnection
  private transmit?: (text: string) => Promise<void>
  private meeting?: Meeting
  private quiet?: () => void
  private retries = 0
  private deadline?: ReturnType<typeof setTimeout>

  constructor(callbacks: Callbacks, openers = meetingPoints()) {
    this.callbacks = callbacks
    this.openers = openers
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  snapshot = () => this.state
  private update(state: State) {
    this.state = state
    this.listeners.forEach(listener => listener())
  }

  send(text: string): Promise<void> {
    if (!this.transmit) return Promise.reject(new Error('No connected device.'))
    return this.transmit(text)
  }

  // Keeps looking for the other device, reconnecting after drops, until close().
  connect(meeting: Meeting) {
    this.close()
    if (!this.openers.length) {
      this.update({ phase: 'idle', error: UNCONFIGURED })
      this.callbacks.onError(UNCONFIGURED)
      return
    }
    this.meeting = meeting
    this.join()
  }

  close() {
    this.meeting = undefined
    this.retries = 0
    this.stop()
  }

  private stop() {
    const open = !!this.transmit
    clearTimeout(this.deadline)
    this.controller.abort()
    this.transmit = undefined
    this.quiet = undefined
    this.pc?.close()
    this.pc = undefined
    this.controller = new AbortController()
    if (this.meeting) {
      const delay = Math.min(20_000, 1000 * 2 ** this.retries++) + Math.random() * 500
      this.deadline = setTimeout(() => this.join(), delay)
      this.update({ phase: 'retrying' })
    } else this.update({ phase: 'idle' })
    if (open) this.callbacks.onClose()
  }

  private connecting() {
    clearTimeout(this.deadline)
    this.deadline = setTimeout(() => this.stop(), 45_000)
    this.update({ phase: 'connecting' })
  }

  private async negotiate(iceServers: RTCIceServer[], offer?: RTCSessionDescriptionInit) {
    const { signal } = this.controller
    const pc = new RTCPeerConnection({ iceServers })
    this.pc = pc
    const failed = () => {
      if (!signal.aborted) this.stop()
    }
    let disconnected: ReturnType<typeof setTimeout> | undefined
    signal.addEventListener('abort', () => clearTimeout(disconnected), { once: true })
    pc.onconnectionstatechange = () => {
      clearTimeout(disconnected)
      if (signal.aborted) return
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') failed()
      else if (pc.connectionState === 'disconnected') disconnected = setTimeout(failed, 10_000)
    }
    let attached = false
    const attach = (channel: RTCDataChannel) => {
      if (signal.aborted || attached || channel.label !== CHANNEL || !channel.ordered ||
          channel.maxRetransmits !== null || channel.maxPacketLifeTime !== null) {
        channel.close()
        return
      }
      attached = true
      signal.addEventListener('abort', () => channel.close(), { once: true })
      channel.onclose = channel.onerror = failed
      const send = bindChannel(channel, signal, text => this.callbacks.onData(text), failed)
      channel.onopen = () => {
        if (signal.aborted) return
        clearTimeout(this.deadline)
        this.quiet?.()
        this.retries = 0
        this.transmit = send
        this.update({ phase: 'open' })
        this.callbacks.onOpen()
      }
    }
    pc.ondatachannel = ({ channel }) => attach(channel)
    if (offer) await pc.setRemoteDescription(offer)
    else attach(pc.createDataChannel(CHANNEL, { ordered: true }))
    signal.throwIfAborted()
    return localCode(pc, signal)
  }

  private join() {
    if (!this.meeting) return
    const { room, key, iceServers = [] } = this.meeting
    const servers = stunServers.length ? [{ urls: stunServers }, ...iceServers] : iceServers
    const { signal } = this.controller
    this.update({ phase: 'joining' })
    try {
      this.quiet = rendezvous({
        openers: this.openers, room, key, signal,
        waiting: () => this.update({ phase: 'waiting' }),
        start: offer => {
          this.connecting()
          return this.negotiate(servers, offer)
        },
        complete: answer => this.pc!.setRemoteDescription(answer),
        failed: () => { if (!signal.aborted) this.stop() },
      })
    } catch {
      if (!signal.aborted) this.stop()
    }
  }
}
