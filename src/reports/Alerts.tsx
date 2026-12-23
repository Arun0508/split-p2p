import { Bell, ChevronDown, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { PageProps } from './data'

type Mode = 'Off' | 'In app' | 'Device'
const key = 'tandem.localAlerts'
const message = 'New activity in Tandem.'
const supported = () => typeof Notification !== 'undefined' && window.isSecureContext

function preference(): Mode {
  try {
    const mode = localStorage.getItem(key)
    if (mode === 'Device' && supported() && Notification.permission === 'granted') return 'Device'
    if (mode === 'In app' || mode === 'Device') return 'In app'
  } catch { /* Storage unavailable. Default to no alerts. */ }
  return 'Off'
}

async function notify() {
  if (!supported() || Notification.permission !== 'granted') return
  const options = { body: message, tag: 'tandem-activity' }
  const worker = await navigator.serviceWorker?.getRegistration()
  if (Notification.permission !== 'granted') return
  if (worker?.active) await worker.showNotification('Tandem', options)
  else new Notification('Tandem', options)
}

export function Alerts({ groups, me, settings }: Pick<PageProps, 'groups' | 'me'> & { settings?: boolean }) {
  const [mode, setMode] = useState(preference)
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState(false)
  const [hint, setHint] = useState('')
  const previous = useRef<{ me: string; ids: Set<string> } | null>(null)

  useEffect(() => {
    const update = (event: StorageEvent) => {
      if (event.key === key || !event.key) setMode(preference())
    }
    window.addEventListener('storage', update)
    return () => window.removeEventListener('storage', update)
  }, [])

  useEffect(() => {
    if (mode === 'Off') {
      previous.current = null
      setNotice(false)
      return
    }
    // Keep only a mounted-page baseline in memory. No persisted IDs or history;
    // initial load, remounts and local edits must not trigger a notification.
    const ids = new Set<string>()
    for (const group of groups) {
      for (const e of group.entries) if (e.actor !== me) ids.add(e.id)
      for (const e of group.held) ids.add(`held:${e.id}`)
    }
    const before = previous.current
    previous.current = { me, ids }
    if (before?.me !== me || ![...ids].some(id => !before.ids.has(id))) return
    setNotice(true)
    if (mode === 'Device') {
      void notify().catch(() => setHint('Device alert unavailable. In-app alerts still work.'))
    }
  }, [groups, me, mode])

  async function choose(next: Mode) {
    let note = ''
    if (next === 'Device') {
      setPending(true)
      let granted = false
      try {
        granted = supported() && (Notification.permission === 'granted' ||
          Notification.permission === 'default' && await Notification.requestPermission() === 'granted')
      } catch { /* Fall back to in-app alerts. */ }
      setPending(false)
      if (!granted) {
        next = 'In app'
        note = 'Device alerts need browser permission. Using in-app alerts instead.'
      }
    }
    setMode(next)
    try {
      localStorage.setItem(key, next)
    } catch {
      note += ' This preference only lasts while this page is open.'
    }
    setHint(note)
  }

  return <>
    {settings && <details className="tr-alert-settings">
      <summary><Bell size={17} aria-hidden /> Local alerts · {mode}<ChevronDown size={15} aria-hidden /></summary>
      <div className="tr-stack">
        <p>For this browser while Friends, Activity or Reports is open. Device alerts only say “{message}”</p>
        <div className="tr-segments" role="group" aria-label="Local alerts">
          {(['Off', 'In app', 'Device'] as const).map(option =>
            <button key={option} type="button" disabled={pending || option === 'Device' && !supported()}
              aria-pressed={mode === option} onClick={() => void choose(option)}>{option}</button>)}
        </div>
        {!supported() && <small>This browser doesn’t support device alerts here.</small>}
        {hint && <small role="status">{hint}</small>}
      </div>
    </details>}
    {notice && <div className="tr-banner" role="status">
      <Bell size={17} aria-hidden /><strong>{message}</strong>
      <button type="button" aria-label="Dismiss notification" onClick={() => setNotice(false)}>
        <X size={18} aria-hidden />
      </button>
    </div>}
  </>
}
