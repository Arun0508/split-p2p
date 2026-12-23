import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Eye, EyeOff, FileCheck2, FileUp, LoaderCircle } from 'lucide-react'

const minimum = 10

export function password(data: FormData, name: string) {
  const value = String(data.get(name) ?? '')
  if (Array.from(value).length < minimum) {
    throw new Error(`Use at least ${minimum} characters for each password.`)
  }
  if (data.has('confirm') && name !== 'filePassword' && value !== data.get('confirm')) {
    throw new Error('The passwords don’t match. Enter the same password twice.')
  }
  return value
}

export function text(data: FormData, name: string) {
  const value = String(data.get(name) ?? '').trim()
  if (!value) throw new Error(name === 'name' ? 'Enter a display name.' : 'Enter a device label.')
  return value
}

export async function readBackup(data: FormData) {
  const file = data.get('file')
  if (!(file instanceof File) || !file.size) throw new Error('Choose a non-empty backup file.')
  try {
    return await file.text()
  } catch {
    throw new Error('Couldn’t read this file. Save it to your device and choose it again.')
  }
}

type FormProps = {
  children: ReactNode
  action: ReactNode
  pending: string
  submit: (data: FormData) => void | Promise<void>
}

export function AccessForm({ children, action, pending, submit }: FormProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const alert = useRef<HTMLParagraphElement>(null)

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      await submit(data)
    } catch (e) {
      const message = e instanceof Error ? e.message : typeof e === 'string' ? e : ''
      setError(e instanceof Error && e.name === 'ZodError'
        ? 'This data doesn’t match the expected format. Check your entries and backup file.'
        : message || 'Something went wrong. Please try again.')
      requestAnimationFrame(() => alert.current?.focus())
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={send} onInput={() => setError('')} aria-busy={busy}>
      <fieldset className="ta-fields" disabled={busy}>
        {children}
        {error && <p className="ta-error" role="alert" ref={alert} tabIndex={-1}>{error}</p>}
        <button className="ta-primary" type="submit" disabled={busy}>
          {busy ? <><LoaderCircle className="ta-spin" aria-hidden="true" />{pending}</> : action}
        </button>
      </fieldset>
    </form>
  )
}

export function DeviceLabel({ initial = 'My device' }: { initial?: string }) {
  return (
    <label>
      Device label
      <input name="device" autoComplete="off" maxLength={50} defaultValue={initial}
        placeholder="e.g. My phone" required />
    </label>
  )
}

export function Password({ label, name, current = false }: {
  label: string
  name: string
  current?: boolean
}) {
  const [shown, setShown] = useState(false)
  const id = useId()
  const hint = !current && name !== 'confirm'
  return (
    <div className="ta-password">
      <label htmlFor={id}>{label}</label>
      <div>
        <input id={id} type={shown ? 'text' : 'password'} name={name}
          autoComplete={current ? 'current-password' : 'new-password'}
          spellCheck={false} autoCapitalize="none" autoCorrect="off" required minLength={minimum}
          aria-describedby={hint ? `${id}-hint` : undefined} />
        <button type="button" onClick={() => setShown(!shown)}
          aria-label={`${shown ? 'Hide' : 'Show'} ${label.toLowerCase()}`}>
          {shown ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
        </button>
      </div>
      {hint && <small id={`${id}-hint`}>At least {minimum} characters</small>}
    </div>
  )
}

export function FilePicker() {
  const [file, setFile] = useState('')
  return (
    <label>
      Backup file
      <span className="ta-picker" aria-hidden="true">
        {file ? <FileCheck2 /> : <FileUp />}
        <span>{file || 'Choose an encrypted file'}</span>
      </span>
      <input className="ta-file" name="file" type="file" aria-label="Backup file" required
        onChange={e => setFile(e.currentTarget.files?.[0]?.name ?? '')} />
    </label>
  )
}
