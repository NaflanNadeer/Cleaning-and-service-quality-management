const cacheName = 'siteops-public-shell-v2'
const shell = ['/', '/field', '/manifest.webmanifest', '/icon.png', '/siteops-512.png']

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('siteops-public-shell-') && key !== cacheName).map(key => caches.delete(key)))).then(() => self.clients.claim()))
})
self.addEventListener('message', event => {
  if (event.data?.type !== 'cache-assets' || !Array.isArray(event.data.urls)) return
  const urls = event.data.urls.slice(0, 80).filter(url => {
    if (typeof url !== 'string') return false
    const target = new URL(url, self.location.origin)
    return target.origin === self.location.origin && target.pathname.startsWith('/_next/static/')
  })
  event.waitUntil(caches.open(cacheName).then(cache => Promise.allSettled(urls.map(url => cache.add(url)))))
})
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return
  if (event.request.mode === 'navigate' && ['/', '/field'].includes(url.pathname)) {
    event.respondWith(fetch(event.request).catch(async () => (await (await caches.open(cacheName)).match(url.pathname)) || Response.error()))
    return
  }
  if (!url.pathname.startsWith('/_next/static/') && !shell.includes(url.pathname)) return
  event.respondWith(caches.open(cacheName).then(async cache => {
    const cached = await cache.match(event.request)
    if (cached) return cached
    const response = await fetch(event.request)
    if (response.ok) await cache.put(event.request, response.clone())
    return response
  }))
})

self.addEventListener('push', event => {
  event.waitUntil(self.registration.showNotification('SiteOps', {
    body: 'You have a new SiteOps notification.',
    icon: '/icon.png',
    tag: 'siteops-notification',
  }))
})
self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil(self.clients.openWindow('/'))
})
