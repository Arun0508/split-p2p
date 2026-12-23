import { useEffect, useState } from 'react'
import { Download, FileKey2, ShieldCheck } from 'lucide-react'
import { AccessForm, Password, password } from './forms'

export type BackupProps = {
  save: (password: string, identityOnly: boolean) => Promise<string>
}

type DownloadFile = { url: string; name: string }

function download(file: DownloadFile) {
  const link = document.createElement('a')
  link.href = file.url
  link.download = file.name
  document.body.append(link)
  try {
    link.click()
  } finally {
    link.remove()
  }
}

function StorageProtection() {
  const [mode, setMode] = useState<'checking' | 'available' | 'requesting' | 'protected' | 'declined' | 'unknown'>('checking')
  const [free, setFree] = useState<number>()
  useEffect(() => {
    let current = true
    const storage = navigator.storage
    if (storage?.estimate) {
      void storage.estimate().then(({ quota, usage }) => {
        if (current && quota !== undefined && usage !== undefined)
          setFree(Math.max(0, Math.floor((quota - usage) / 1048576)))
      }, () => { if (current) setFree(undefined) })
    }
    if (!storage?.persisted || !storage.persist) setMode('unknown')
    else void storage.persisted().then(
      persisted => { if (current) setMode(persisted ? 'protected' : 'available') },
      () => { if (current) setMode('unknown') },
    )
    return () => { current = false }
  }, [])

  async function request() {
    setMode('requesting')
    try {
      setMode(await navigator.storage.persist() ? 'protected' : 'declined')
    } catch {
      setMode('unknown')
    }
  }

  return <details>
    <summary>Browser storage</summary>
    <div className="stack">
      <small>{free === undefined ? 'Free space estimate unavailable.' : `About ${free.toLocaleString()} MiB available for this site.`}</small>
      <p role="status">{{
        checking: 'Checking storage protection…',
        available: 'The browser may delete local data when space runs low.',
        requesting: 'Waiting for the browser…',
        protected: 'Persistent storage enabled. Clearing site data still deletes your vault.',
        declined: 'Persistent storage was not granted. Keep a recent encrypted backup elsewhere.',
        unknown: 'Cannot verify storage protection in this browser. Keep a recent encrypted backup elsewhere.',
      }[mode]}</p>
      {(mode === 'available' || mode === 'declined') &&
        <button type="button" onClick={request}>Request persistent storage</button>}
    </div>
  </details>
}

export function Backup({ save }: BackupProps) {
  const [file, setFile] = useState<DownloadFile>()
  useEffect(() => () => {
    // Safari may still be reading the URL when the user navigates away.
    if (file) setTimeout(() => URL.revokeObjectURL(file.url), 60_000)
  }, [file])

  async function prepare(data: FormData) {
    const secret = password(data, 'password')
    const identityOnly = data.get('kind') === 'identity'
    setFile(undefined)
    const encrypted = await save(secret, identityOnly)
    if (!encrypted) throw new Error('The backup was empty. No file was downloaded.')
    const kind = identityOnly ? 'identity' : 'backup'
    const name = `tandem-${kind}-${new Date().toISOString().slice(0, 10)}.json`
    const url = URL.createObjectURL(new Blob([encrypted], { type: 'application/json' }))
    const next = { url, name }
    setFile(next)
    try {
      download(next)
    } catch {
      throw new Error('Couldn’t start the download. Use the file link below to save it manually.')
    }
  }

  return (
    <section className="ta-backup">
      <div>
        <h2>Encrypted backup</h2>
        <p>Save a copy outside this browser. Clearing site data or running low on space can erase your vault.</p>
      </div>
      <StorageProtection />
      <AccessForm submit={prepare} pending="Encrypting…" action={<><Download aria-hidden="true" />Download backup</>}>
        <fieldset className="ta-options">
          <legend>What to include</legend>
          <label>
            <input name="kind" type="radio" value="full" defaultChecked />
            <span>Full backup<small>Identity, groups and expense history</small></span>
          </label>
          <label>
            <input name="kind" type="radio" value="identity" />
            <span>Identity only<small>No groups or expense history</small></span>
          </label>
        </fieldset>
        <div className="ta-fields" key={file?.url}>
          <Password label="Backup password" name="password" />
          <Password label="Confirm backup password" name="confirm" />
        </div>
        <p className="ta-note">
          <ShieldCheck aria-hidden="true" />
          Keep this password separate from the file. It can’t be reset. Restore only in a browser without a vault.
        </p>
      </AccessForm>
      {file && (
        <div role="status" className="ta-download">
          <FileKey2 aria-hidden="true" />
          <div>
            <p>Backup ready. Check Downloads or tap the file and choose Share → Save to Files.</p>
            <a href={file.url} download={file.name}>{file.name}</a>
          </div>
        </div>
      )}
    </section>
  )
}
