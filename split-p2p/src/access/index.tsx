import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowRight, CircleHelp, HardDrive, KeyRound, LockKeyhole,
  RotateCcw, ShieldCheck, UserRound, UsersRound, WifiOff, X,
} from 'lucide-react'
import { AccessForm, DeviceLabel, FilePicker, Password, password, readBackup, text } from './forms'
import wallet from './wallet.svg'
import './access.css'

export { Backup } from './Backup'

export type GateProps = {
  existing: boolean
  invited: boolean
  unlock: (password: string) => Promise<void>
  create: (name: string, avatar: string, label: string, password: string) => Promise<void>
  restore: (file: string, filePassword: string, label: string, newPassword: string) => Promise<void>
}

const avatars = [
  ['🍋', 'Lemon'], ['🐼', 'Panda'], ['🌊', 'Wave'],
  ['🦊', 'Fox'], ['🌿', 'Herb'], ['🌻', 'Sunflower'],
] as const

function Header() {
  const help = useRef<HTMLDialogElement>(null)
  return (
    <header className="ta-header">
      <div className="ta-brand"><img src="./mark.svg" width="42" height="42" alt="" />Tandem</div>
      <button className="ta-help" aria-haspopup="dialog" onClick={() => help.current?.showModal()}>
        <CircleHelp aria-hidden="true" /> How it works
      </button>
      <dialog ref={help} aria-labelledby="ta-help-title">
        <div className="ta-dialog-title">
          <h2 id="ta-help-title">How Tandem works</h2>
          <button aria-label="Close" onClick={() => help.current?.close()}><X aria-hidden="true" /></button>
        </div>
        <h3><UsersRound aria-hidden="true" />Split with your group</h3>
        <p>Create a group or open an invitation. Add expenses, see who owes whom, and record payments made outside Tandem.</p>
        <h3><WifiOff aria-hidden="true" />Work offline</h3>
        <p>Open Tandem online first so your browser can save the app. You can then log expenses offline. Reconnect with your group to sync changes.</p>
        <h3><HardDrive aria-hidden="true" />Keep a backup</h3>
        <p>Your encrypted vault lives in this browser, not a cloud account. Storage may not persist if space runs low, you clear site data, or you use private browsing. Save a full backup elsewhere. Passwords can’t be reset.</p>
        <h3><ShieldCheck aria-hidden="true" />Browser support</h3>
        <p>Use current Safari on iPhone or iPad, Chrome on Android, or a recent desktop browser. Allow site storage (IndexedDB). Offline use needs HTTPS and service workers; live sync needs WebRTC.</p>
        <p>For a home screen app, use Share → Add to Home Screen in Safari or Install app in Chrome. On iPhone, install first and create your vault in the app. Browser and app storage can be separate.</p>
      </dialog>
    </header>
  )
}

type Screen = 'welcome' | 'profile' | 'secure' | 'restore'

function Welcome({ invited, go }: { invited: boolean; go: (screen: Screen) => void }) {
  return (
    <>
      <main className="ta-hero">
        <div className="ta-intro">
          {invited && <span className="ta-invite"><UsersRound aria-hidden="true" />Group invitation</span>}
          <h1 tabIndex={-1}>
            Split expenses.<br />
            <span>Stay in <span className="ta-swish">sync.
              <svg viewBox="0 0 192 18" aria-hidden="true" preserveAspectRatio="none">
                <path d="M3 12C48 1 122-5 186 8q9 2 2 6C127 8 63 11 5 18q-7-2-2-6Z" />
              </svg>
            </span></span>
          </h1>
          <p>{invited
            ? 'Create a local vault or restore a backup to continue with your invitation.'
            : 'From rent to road trips, see who owes what and settle up with friends.'}</p>
          <div className="ta-actions">
            <button className="ta-primary" onClick={() => go('profile')}>
              Get started <ArrowRight aria-hidden="true" />
            </button>
            <button onClick={() => go('restore')}><RotateCcw aria-hidden="true" /> Restore backup</button>
          </div>
        </div>
        <img className="ta-art" src={wallet} width="640" height="540" alt="" />
      </main>
      <footer className="ta-benefits">
        <span><LockKeyhole aria-hidden="true" />Encrypted</span>
        <span><WifiOff aria-hidden="true" />Works offline</span>
        <span><UserRound aria-hidden="true" />No sign-up</span>
      </footer>
    </>
  )
}

export function Gate({ existing, invited, unlock, create, restore }: GateProps) {
  const [screen, setScreen] = useState<Screen>('welcome')
  const [profile, setProfile] = useState({ name: '', avatar: '🍋', label: 'My device' })
  const gate = useRef<HTMLDivElement>(null)
  const view = existing ? 'unlock' : screen
  const step = view === 'profile' ? 1 : view === 'secure' ? 2 : null

  useEffect(() => {
    gate.current?.querySelector('h1')?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }, [view])

  const back = (
    <div className="ta-form-nav">
      <button type="button" onClick={() => setScreen(view === 'secure' ? 'profile' : 'welcome')}>
        <ArrowLeft aria-hidden="true" /> Back
      </button>
      {step && <span>Step {step} of 2</span>}
    </div>
  )
  const warning = (
    <p className="ta-note">
      <HardDrive aria-hidden="true" />
      This vault stays in this browser. Clearing site data or running low on space can erase it.
      Keep a backup elsewhere. There’s no password reset.
    </p>
  )

  return (
    <div className="ta-gate" ref={gate}>
      <Header />
      {view === 'welcome' ? <Welcome invited={invited} go={setScreen} /> : (
        <main className="ta-panel" key={view}>
          {view === 'profile' && (
            <AccessForm pending="Continuing…" action={<>Continue <ArrowRight aria-hidden="true" /></>}
              submit={data => {
                setProfile({ name: text(data, 'name'), avatar: String(data.get('avatar')), label: text(data, 'device') })
                setScreen('secure')
              }}>
              {back}
              <div>
                <h1 tabIndex={-1}>Your profile</h1>
                <p>Pick a name and avatar your group will recognize.</p>
              </div>
              <fieldset className="ta-avatars">
                <legend>Avatar</legend>
                <div>
                  {avatars.map(([emoji, label]) => (
                    <label key={emoji}>
                      <input type="radio" name="avatar" value={emoji}
                        aria-label={label} defaultChecked={profile.avatar === emoji} />
                      <span aria-hidden="true">{emoji}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <label>
                Display name
                <input name="name" autoComplete="nickname" required maxLength={50}
                  defaultValue={profile.name} placeholder="Your name" />
              </label>
              <DeviceLabel initial={profile.label} />
            </AccessForm>
          )}
          {view === 'secure' && (
            <AccessForm pending="Creating vault…" action={<>Create vault <LockKeyhole aria-hidden="true" /></>}
              submit={data => create(profile.name, profile.avatar, profile.label, password(data, 'password'))}>
              {back}
              <div>
                <h1 tabIndex={-1}>Secure your vault</h1>
                <p>Choose a password to encrypt your data on this device.</p>
              </div>
              <Password name="password" label="Vault password" />
              <Password name="confirm" label="Confirm vault password" />
              {warning}
            </AccessForm>
          )}
          {view === 'restore' && (
            <AccessForm pending="Restoring vault…" action={<>Restore vault <RotateCcw aria-hidden="true" /></>}
              submit={async data => {
                const filePassword = password(data, 'filePassword')
                const label = text(data, 'device')
                const newPassword = password(data, 'password')
                await restore(await readBackup(data), filePassword, label, newPassword)
              }}>
              {back}
              <div>
                <h1 tabIndex={-1}>Restore backup</h1>
                <p>Open your encrypted backup, then set a local password for this device.</p>
              </div>
              <FilePicker />
              <Password name="filePassword" label="Backup password" current />
              <DeviceLabel />
              <Password name="password" label="New vault password" />
              <Password name="confirm" label="Confirm new vault password" />
              {warning}
            </AccessForm>
          )}
          {view === 'unlock' && (
            <AccessForm pending="Unlocking…" action={<>Unlock <ArrowRight aria-hidden="true" /></>}
              submit={data => unlock(password(data, 'password'))}>
              <div>
                <span className="ta-lock"><LockKeyhole aria-hidden="true" /></span>
                <h1 tabIndex={-1}>Welcome back</h1>
                <p>{invited ? 'Unlock your vault to continue with your invitation.' : 'Your vault is locked on this device.'}</p>
              </div>
              <Password name="password" label="Vault password" current />
            </AccessForm>
          )}
          {view === 'unlock' && (
            <details className="ta-forgot">
              <summary><KeyRound aria-hidden="true" />Forgot your password?</summary>
              <p>Vault passwords can’t be reset. If you have an encrypted backup and its password,
                open Tandem in another browser or on a device without a vault to restore it.
                Don’t clear this browser’s data.</p>
            </details>
          )}
        </main>
      )}
    </div>
  )
}
