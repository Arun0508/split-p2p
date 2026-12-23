import { serverUrl } from './signaling'

// Build-time settings. Unset values use the defaults; "none" disables a list.
const env = import.meta.env as Record<string, string | undefined>
const DEFAULT_RELAYS = [
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://nostr.mom',
  'wss://relay.snort.social',
  'wss://nostr.bitcoiner.social',
]
const DEFAULT_STUN = ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302']

function list(value: string | undefined, fallback: string[]) {
  if (value === undefined) return fallback
  return value.trim().toLowerCase() === 'none' ? [] : value.split(/[\s,]+/).filter(Boolean)
}
// Accepts the https:// address Wrangler prints as well as wss://.
function sockets(urls: string[]) {
  return urls.map(url => url.replace(/^http(s?):\/\//i, 'ws$1://')).filter(url => {
    try { return !!serverUrl(url) } catch { return false }
  })
}

export const signalServers = sockets(list(env.VITE_SIGNAL_URL, []))
export const nostrRelays = sockets(list(env.VITE_NOSTR_RELAYS, DEFAULT_RELAYS))
export const stunServers = list(env.VITE_STUN_URLS, DEFAULT_STUN).filter(url => /^stuns?:[^\s/@?#]+$/i.test(url))
