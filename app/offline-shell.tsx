'use client'

import { useEffect } from 'react'

export default function OfflineShell() {
  useEffect(() => {
    if (!('serviceWorker' in navigator) || process.env.NODE_ENV !== 'production') return
    let cancelled = false
    void navigator.serviceWorker.register('/siteops-sw.js').then(() => navigator.serviceWorker.ready).then(registration => {
      if (cancelled) return
      const urls = performance.getEntriesByType('resource').map(resource => resource.name)
      registration.active?.postMessage({ type: 'cache-assets', urls })
    }).catch(() => {
      // A normal browser session still works if installation is unavailable.
    })
    return () => { cancelled = true }
  }, [])
  return null
}
