import { useState, useSyncExternalStore } from 'react'
import { ArrowRightLeft, Radio } from 'lucide-react'
import type { PeerLink } from './PeerLink'
import { ReceiveCode, ShareCode } from './Codes'
import { serverUrl } from './signaling'
import './pairing.css'

type Props = { link: PeerLink; room: string }
const SERVER_KEY = 'tandem.signalingServer'
function savedServer() {
  try { return serverUrl(localStorage.getItem(SERVER_KEY) ?? '') }
  catch { return '' }
}

const status = {
  idle: 'Pair directly',
  preparing: 'Gathering network addresses…',
  joining: 'Contacting signaling server…',
  waiting: 'Waiting for the other device…',
  retrying: 'Reconnecting automatically…',
  connecting: 'Connecting devices…',
  offer: 'Share your offer privately',
  answer: 'Send this answer back privately',
  open: 'Devices connected',
}

function Setup({ link, room }: Props) {
  const [address, setAddress] = useState(savedServer)
  const [stun, setStun] = useState('')
  const [useRelay, setUseRelay] = useState(false)
  const [turn, setTurn] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')

  function start(method: 'signal' | 'manual', code?: string) {
    const servers: RTCIceServer[] = []
    if (stun.trim()) {
      if (!/^stuns?:[^\s/@?#]+$/i.test(stun.trim())) return setError('Enter a STUN URL like stun:host:3478.')
      servers.push({ urls: stun.trim() })
    }
    if (useRelay) {
      if (!/^turns?:[^\s/@?#]+(\?transport=(udp|tcp))?$/i.test(turn.trim()) || !username || !password) {
        return setError('Enter the TURN URL, username and password, or turn off the relay.')
      }
      servers.push({ urls: turn.trim(), username, credential: password })
    }
    if (method === 'manual') return void link.manual(servers, code)
    let url: string
    try { url = serverUrl(address.trim()) }
    catch { return setError('Use a ws:// or wss:// URL without credentials, query or fragment.') }
    try { localStorage.setItem(SERVER_KEY, url) } catch { /* Private browsing may disable storage. */ }
    link.connect(url, room, servers)
  }

  return <>
    <small>On the same network, create an offer on one device and answer it on the other. No server needed.</small>
    <button type="button" className="primary" onClick={() => start('manual')}>
      <ArrowRightLeft size={17} />Create offer
    </button>
    <ReceiveCode kind="offer" submit={code => start('manual', code)} />
    <div className="peer-rule" />
    <strong>Find each other automatically</strong>
    <small>Optional. Use the same trusted server on both devices. It sees room and network details, not your expenses. Its URL is saved here, so leave out secrets.</small>
    <div className="peer-row">
      <label>Signaling server URL
        <input type="url" placeholder="wss://your-server" autoComplete="off" autoCapitalize="none"
          spellCheck={false} value={address} onChange={e => setAddress(e.target.value)} />
      </label>
      <button type="button" disabled={!room || !address.trim()} onClick={() => start('signal')}>
        <Radio size={17} />Connect
      </button>
    </div>
    <details>
      <summary>Network options</summary>
      <div className="peer-fields">
        <small>For different networks, try STUN to discover your public address. If direct connections fail, TURN can relay encrypted traffic. Use only servers you trust.</small>
        <label>STUN URL
          <input autoComplete="off" autoCapitalize="none" placeholder="stun:host:3478" value={stun}
            onChange={e => setStun(e.target.value)} />
        </label>
        <label className="peer-check">
          <input type="checkbox" checked={useRelay} onChange={e => {
            setUseRelay(e.target.checked)
            if (!e.target.checked) {
              setUsername('')
              setPassword('')
            }
          }} />
          Allow TURN relay
        </label>
        {useRelay && <>
          <label>TURN URL
            <input autoComplete="off" autoCapitalize="none" placeholder="turns:host:5349" value={turn}
              onChange={e => setTurn(e.target.value)} />
          </label>
          <label>TURN username
            <input autoComplete="off" autoCapitalize="none" value={username} onChange={e => setUsername(e.target.value)} />
          </label>
          <label>TURN password
            <input type="password" autoComplete="off" value={password} onChange={e => setPassword(e.target.value)} />
          </label>
        </>}
      </div>
    </details>
    {error && <small role="alert" className="error">{error}</small>}
  </>
}

export function Pairing({ link, room }: Props) {
  const { phase, code, error } = useSyncExternalStore(link.subscribe, link.snapshot)
  const exchanging = phase === 'offer' || phase === 'answer'
  return <section aria-label="Pair devices" className="peer-fields">
    <strong role="status">{status[phase]}</strong>
    {error && <small role="alert" className="error">{error}</small>}
    {phase === 'idle' ? <Setup key={room} link={link} room={room} /> : <>
      {exchanging && code && <>
        <small>{phase === 'offer'
          ? 'Scan or paste this on the other device, then bring its answer back here.'
          : 'Scan or paste this on the first device and apply the answer.'} Codes include network details and expire in five minutes.</small>
        <ShareCode kind={phase} code={code} />
        {phase === 'offer' && <ReceiveCode kind="answer" submit={answer => void link.applyAnswer(answer)} />}
      </>}
      {phase === 'waiting' && <small>Choose Connect on the other device using the same server.</small>}
      {phase === 'retrying' && <small>Check that your signaling server is online or disconnect to pair manually.</small>}
      <button type="button" onClick={() => link.close()}>
        {exchanging || phase === 'preparing' ? 'Start over' : 'Disconnect'}
      </button>
    </>}
  </section>
}
