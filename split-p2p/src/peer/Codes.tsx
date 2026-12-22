import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, Copy } from 'lucide-react'

type Kind = 'offer' | 'answer'

export function ShareCode({ kind, code }: { kind: Kind; code: string }) {
  const [qr, setQr] = useState<string>()
  const [hint, setHint] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    let active = true
    import('qrcode')
      .then(qr => qr.toDataURL(code, { errorCorrectionLevel: 'L', width: 800 }))
      .then(src => { if (active) setQr(src) })
      .catch(() => { if (active) setQr('') })
    return () => { active = false }
  }, [code])

  async function copy() {
    try {
      await navigator.clipboard.writeText(code)
      setHint('Copied. Share privately, then clear your clipboard.')
    } catch {
      field.current?.focus()
      field.current?.select()
      setHint('Copy the selected text manually.')
    }
  }
  return <>
    {qr && <img className="peer-qr" src={qr} alt={`Scan this ${kind} on the other device`} />}
    {qr === '' && <small>QR unavailable. Copy the code instead.</small>}
    <label>Your {kind}
      <textarea ref={field} readOnly rows={2} value={code} autoComplete="off" spellCheck={false}
        onFocus={e => e.target.select()} />
    </label>
    <button type="button" onClick={copy}><Copy size={16} />Copy {kind}</button>
    {hint && <small role="status">{hint}</small>}
  </>
}

type Detector = new (options: { formats: string[] }) => {
  detect: (video: HTMLVideoElement) => Promise<{ rawValue: string }[]>
}

function Scanner({ detector, onResult }: { detector: Detector; onResult: (code?: string) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    let stream: MediaStream | undefined
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const stop = () => stream?.getTracks().forEach(track => track.stop())
    async function start() {
      const reader = new detector({ formats: ['qr_code'] })
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
      if (!active || !video.current) return stop()
      video.current.srcObject = stream
      await video.current.play()
      async function read() {
        if (!active || !video.current) return
        try {
          const [result] = await reader.detect(video.current)
          if (!active) return
          if (result) onResult(result.rawValue)
          else timer = setTimeout(read, 200)
        } catch { if (active) onResult() }
      }
      await read()
    }
    start().catch(() => { if (active) onResult() })
    return () => {
      active = false
      clearTimeout(timer)
      stop()
    }
  }, [detector, onResult])
  return <video className="peer-qr" aria-label="QR camera" muted playsInline ref={video} />
}

export function ReceiveCode({ kind, submit }: { kind: Kind; submit: (code: string) => void }) {
  const [text, setText] = useState('')
  const [scanning, setScanning] = useState(false)
  const [failed, setFailed] = useState(false)
  const detector = (globalThis as { BarcodeDetector?: Detector }).BarcodeDetector
  const scanned = useCallback((code?: string) => {
    setScanning(false)
    setFailed(!code)
    if (code) setText(code)
  }, [])
  return <>
    <label>{kind === 'offer' ? 'Offer' : 'Answer'} from other device
      <textarea rows={2} placeholder={`Paste ${kind} here`} value={text} maxLength={32_768}
        spellCheck={false} autoComplete="off" disabled={scanning} onChange={e => setText(e.target.value)} />
    </label>
    {scanning && detector && <Scanner detector={detector} onResult={scanned} />}
    {failed && <small role="alert">Camera unavailable. Paste the code instead.</small>}
    <div className="peer-row">
      {detector && navigator.mediaDevices && <button type="button" onClick={() => setScanning(!scanning)}>
        <Camera size={16} />{scanning ? 'Stop scanning' : `Scan ${kind}`}
      </button>}
      <button type="button" disabled={scanning || !text.trim()} onClick={() => submit(text.trim())}>
        {kind === 'offer' ? 'Create answer' : 'Apply answer'}
      </button>
    </div>
  </>
}
