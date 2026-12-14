import { useState } from 'react'

export default function PushControls({ account, publicKey, translate: t }: {
  account: string; publicKey: string; translate: (text: string) => string
}) {
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  async function update(enabled: boolean) {
    setBusy(true)
    setMessage('')
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        setMessage('This browser does not support push notifications.')
        return
      }
      if (enabled && await Notification.requestPermission() !== 'granted') {
        setMessage('Browser notification permission was not granted.')
        return
      }
      const registration = await navigator.serviceWorker.getRegistration()
      if (!registration?.active) {
        setMessage('Reload SiteOps before changing browser notifications.')
        return
      }
      let subscription = await registration.pushManager.getSubscription()
      if (!subscription && enabled) {
        const key = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(publicKey.length / 4) * 4, '=')), value => value.charCodeAt(0))
        subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
      }
      if (subscription) {
        const { endpoint, keys } = subscription.toJSON()
        const response = await fetch('/api/siteops', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: enabled ? 'subscribe-push' : 'unsubscribe-push', expectedWorkspace: account, endpoint, ...keys }),
        })
        if (!response.ok) throw new Error()
        if (!enabled && (await response.json()).removed) await subscription.unsubscribe()
      }
      setMessage(enabled ? 'Browser notifications enabled for this workspace.' : 'Browser notifications disabled for this workspace.')
    } catch {
      setMessage('Could not update browser notifications.')
    } finally {
      setBusy(false)
    }
  }

  return <section className="action-form">
    <h3>{t('Browser notifications')}</h3>
    <div className="heading-actions">
      <button type="button" className="button secondary" disabled={busy} onClick={() => void update(true)}>{t('Enable on this device')}</button>
      <button type="button" className="button secondary" disabled={busy} onClick={() => void update(false)}>{t('Disable on this device')}</button>
    </div>
    {message && <p role="status">{t(message)}</p>}
  </section>
}
