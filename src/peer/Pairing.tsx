import { useState, useSyncExternalStore } from 'react'
import { RefreshCw } from 'lucide-react'
import type { PeerLink } from './PeerLink'
import './pairing.css'

type Props = {
  link: PeerLink
  // Shown while waiting, e.g. what the other person should do.
  hint?: string
  reconnect: (iceServers: RTCIceServer[]) => void
}

const status = {
  idle: 'Not connected',
  joining: 'Contacting meeting point…',
  waiting: 'Waiting for the other device…',
  retrying: 'Reconnecting automatically…',
  connecting: 'Connecting devices…',
  open: 'Devices connected',
}

function NetworkOptions({ reconnect }: Pick<Props, 'reconnect'>) {
  const [stun, setStun] = useState('')
  const [turn, setTurn] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')

  function apply() {
    const servers: RTCIceServer[] = []
    if (stun.trim()) {
      if (!/^stuns?:[^\s/@?#]+$/i.test(stun.trim())) return setError('Enter a STUN URL like stun:host:3478.')
      servers.push({ urls: stun.trim() })
    }
    if (turn.trim() || username || password) {
      if (!/^turns?:[^\s/@?#]+(\?transport=(udp|tcp))?$/i.test(turn.trim()) || !username || !password) {
        return setError('Enter the TURN URL, username and password, or leave all three empty.')
      }
      servers.push({ urls: turn.trim(), username, credential: password })
    }
    setError('')
    reconnect(servers)
  }

  return <details>
    <summary>Network options</summary>
    <div className="peer-fields">
      <small>Most networks connect directly. If two networks never connect, a TURN server you trust can relay the encrypted traffic. These settings aren’t saved.</small>
      <label>Extra STUN URL
        <input autoComplete="off" autoCapitalize="none" placeholder="stun:host:3478" value={stun}
          onChange={e => setStun(e.target.value)} />
      </label>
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
      {error && <small role="alert" className="error">{error}</small>}
      <button type="button" onClick={apply}><RefreshCw size={16} />Reconnect with these settings</button>
    </div>
  </details>
}

export function Pairing({ link, hint, reconnect }: Props) {
  const { phase, error } = useSyncExternalStore(link.subscribe, link.snapshot)
  return <section aria-label="Connection" className="peer-fields">
    <strong role="status">{status[phase]}</strong>
    {error && <small role="alert" className="error">{error}</small>}
    {phase === 'waiting' && hint && <small>{hint}</small>}
    {phase === 'retrying' && <small>Still looking. Check that both devices are online.</small>}
    {phase === 'idle'
      ? <button type="button" onClick={() => reconnect([])}>Connect</button>
      : <button type="button" onClick={() => link.close()}>Disconnect</button>}
    <NetworkOptions reconnect={reconnect} />
  </section>
}
