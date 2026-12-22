import { bindChannel } from './channel'
import { description, discover, localCode } from './signaling'

type Callbacks = {
  onOpen: () => void
  onClose: () => void
  onData: (text: string) => void
  onError: (message: string) => void
}
type State = {
  phase: 'idle' | 'joining' | 'waiting' | 'retrying' | 'preparing' | 'offer' | 'answer' | 'connecting' | 'open'
  code?: string
  error?: string
}

const CHANNEL = 'tandem-v1'
const RETRY = 'Connection lost. Create a fresh offer on one device and exchange codes again.'

export class PeerLink {
  private callbacks: Callbacks
  private state: State = { phase: 'idle' }
  private listeners = new Set<() => void>()
  private controller = new AbortController()
  private pc?: RTCPeerConnection
  private transmit?: (text: string) => Promise<void>
  private discovery?: { url: string; room: string; iceServers: RTCIceServer[] }
  private retries = 0
  private deadline?: ReturnType<typeof setTimeout>

  constructor(callbacks: Callbacks) {
    this.callbacks = callbacks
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

  close() {
    this.discovery = undefined
    this.retries = 0
    this.stop()
  }

  private stop(error?: string) {
    const open = !!this.transmit
    clearTimeout(this.deadline)
    this.controller.abort()
    this.transmit = undefined
    this.pc?.close()
    this.pc = undefined
    this.controller = new AbortController()
    if (this.discovery) {
      const delay = Math.min(20_000, 1000 * 2 ** this.retries++) + Math.random() * 500
      this.deadline = setTimeout(() => this.join(), delay)
      this.update({ phase: 'retrying' })
    } else this.update({ phase: 'idle', error })
    if (open) this.callbacks.onClose()
    if (error && !this.discovery) this.callbacks.onError(error)
  }

  private connecting() {
    clearTimeout(this.deadline)
    this.deadline = setTimeout(() => this.stop(RETRY), 45_000)
    this.update({ phase: 'connecting' })
  }

  private async negotiate(iceServers: RTCIceServer[], offer?: RTCSessionDescriptionInit) {
    const { signal } = this.controller
    const pc = new RTCPeerConnection({ iceServers })
    this.pc = pc
    const failed = () => {
      if (!signal.aborted) this.stop(RETRY)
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

  async manual(iceServers: RTCIceServer[], offer?: string) {
    this.close()
    const { signal } = this.controller
    this.update({ phase: 'preparing' })
    try {
      const remote = offer === undefined ? undefined : description(offer, 'offer')
      const code = await this.negotiate(iceServers, remote)
      if (signal.aborted || this.transmit) return
      this.update({ phase: remote ? 'answer' : 'offer', code })
      this.deadline = setTimeout(() => this.stop('Pairing expired. Start again with a fresh offer.'), 300_000)
    } catch {
      if (!signal.aborted) this.stop(offer === undefined
        ? 'Could not create an offer. Check WebRTC support and network options.'
        : 'Could not read this offer. Paste the complete offer or request a fresh one.')
    }
  }

  async applyAnswer(raw: string) {
    if (!this.pc || this.state.phase !== 'offer') return
    const { signal } = this.controller
    const code = this.state.code
    this.update({ phase: 'connecting' })
    try {
      await this.pc.setRemoteDescription(description(raw, 'answer'))
      // Keep the original offer deadline if the pasted answer is invalid.
      if (!signal.aborted && !this.transmit) this.connecting()
    } catch {
      if (signal.aborted) return
      const error = 'Invalid answer. Paste the complete answer for this offer or start over.'
      this.update({ phase: 'offer', code, error })
      this.callbacks.onError(error)
    }
  }

  connect(url: string, room: string, iceServers: RTCIceServer[]) {
    this.close()
    this.discovery = { url, room, iceServers }
    this.join()
  }

  private join() {
    if (!this.discovery) return
    const { url, room, iceServers } = this.discovery
    const { signal } = this.controller
    this.update({ phase: 'joining' })
    try {
      discover(url, room, signal,
        () => this.update({ phase: 'waiting' }),
        offer => {
          this.connecting()
          return this.negotiate(iceServers, offer)
        },
        answer => this.pc!.setRemoteDescription(answer),
        () => { if (!signal.aborted) this.stop() },
      )
    } catch {
      this.discovery = undefined
      this.stop('Could not open signaling. Check the server URL and use wss:// on HTTPS.')
    }
  }
}
