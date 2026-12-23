import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera } from 'lucide-react'

export function QrCode({ value, label }: { value: string; label: string }) {
  const [qr, setQr] = useState<string>()
  useEffect(() => {
    let active = true
    import('qrcode')
      .then(qr => qr.toDataURL(value, { errorCorrectionLevel: 'L', width: 800 }))
      .then(src => { if (active) setQr(src) })
      .catch(() => { if (active) setQr('') })
    return () => { active = false }
  }, [value])
  if (qr === '') return <small>QR unavailable. Share the link instead.</small>
  return qr ? <img className="peer-qr" src={qr} alt={label} /> : null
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

// Renders nothing where the browser can't read QR codes; the phone's own
// camera app can still open the invitation link.
export function ScanQr({ onScan }: { onScan: (text: string) => void }) {
  const [scanning, setScanning] = useState(false)
  const [failed, setFailed] = useState(false)
  const latest = useRef(onScan)
  useEffect(() => { latest.current = onScan })
  const detector = (globalThis as { BarcodeDetector?: Detector }).BarcodeDetector
  const scanned = useCallback((text?: string) => {
    setScanning(false)
    setFailed(!text)
    if (text) latest.current(text)
  }, [])
  if (!detector || !navigator.mediaDevices) return null
  return <>
    {scanning && <Scanner detector={detector} onResult={scanned} />}
    {failed && <small role="alert">Camera unavailable. Paste the link instead.</small>}
    <button type="button" onClick={() => setScanning(!scanning)}>
      <Camera size={16} />{scanning ? 'Stop scanning' : 'Scan QR code'}
    </button>
  </>
}
