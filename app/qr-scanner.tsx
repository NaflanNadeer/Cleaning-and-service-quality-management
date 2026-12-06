'use client'

import { useEffect, useRef, useState } from 'react'
import { QrCode } from 'lucide-react'

function locationCode(value: string, origin: string) {
  try {
    const url = new URL(value.trim())
    const token = url.searchParams.get('location')
    if (url.origin === origin && url.pathname === '/' && token && /^[A-Za-z0-9_-]{32}$/.test(token)) return token
  } catch { /* A QR code may contain plain text or another service's URL. */ }
}

export default function QrScanner({ translate }: { translate: (label: string) => string }) {
  const [started, setStarted] = useState(false)
  const [error, setError] = useState('')
  const video = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    if (!started) return
    let stream: MediaStream | undefined
    let cancel = false
    let frame = 0
    async function scan() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access requires a secure browser connection.')
        const { default: decode } = await import('jsqr')
        if (cancel) return
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 640 }, height: { ideal: 480 } }, audio: false })
        if (cancel) { stream.getTracks().forEach(track => track.stop()); return }
        const player = video.current
        if (!player) return
        player.srcObject = stream
        await player.play()
        const canvas = document.createElement('canvas')
        const context = canvas.getContext('2d', { willReadFrequently: true })
        if (!context) throw new Error('This browser cannot scan the camera feed.')
        let last = 0
        const next = (time: number) => {
          if (cancel) return
          if (time - last >= 140 && player.readyState >= 2 && player.videoWidth && player.videoHeight) {
            last = time
            const ratio = Math.min(1, 640 / player.videoWidth)
            canvas.width = Math.floor(player.videoWidth * ratio)
            canvas.height = Math.floor(player.videoHeight * ratio)
            context.drawImage(player, 0, 0, canvas.width, canvas.height)
            const decoded = decode(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)
            if (decoded) {
              const code = locationCode(decoded.data, window.location.origin)
              if (code) {
                stream?.getTracks().forEach(track => track.stop())
                window.location.assign('/?location=' + encodeURIComponent(code))
                return
              }
              setError('This QR code is for another site or service. Scan a SiteOps location code.')
            }
          }
          frame = requestAnimationFrame(next)
        }
        frame = requestAnimationFrame(next)
      } catch {
        if (!cancel) {
          setError('Camera access is unavailable. Paste the link from a SiteOps location QR code below.')
          setStarted(false)
        }
      }
    }
    void scan()
    return () => {
      cancel = true
      cancelAnimationFrame(frame)
      stream?.getTracks().forEach(track => track.stop())
    }
  }, [started])

  return <div className="form">
    {started ? <><video ref={video} playsInline muted className="qr-camera" aria-label={translate('Camera preview')} /><button className="button secondary" onClick={() => setStarted(false)}>{translate('Stop camera')}</button></>
      : <button className="button primary" onClick={() => { setError(''); setStarted(true) }}><QrCode size={17} /> {translate('Start camera')}</button>}
    <form className="form" onSubmit={event => {
      event.preventDefault()
      const code = locationCode(String(new FormData(event.currentTarget).get('location')), window.location.origin)
      if (code) window.location.assign('/?location=' + encodeURIComponent(code))
      else setError('Enter a SiteOps location link from this workspace’s web address.')
    }}><label>{translate('Location QR link')}<input name="location" type="url" placeholder="https://…/?location=…" required /></label>
      <button className="button secondary">{translate('Open location')}</button>
    </form>
    {error && <div className="alert" role="alert">{translate(error)}</div>}
  </div>
}
