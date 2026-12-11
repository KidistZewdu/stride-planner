const assets = __STRIDE_ASSETS__
const cacheName = __STRIDE_CACHE__
const assetPaths = new Set(assets)
const indexPath = '/index.html'

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName)
    const requests = assets.map((asset) => new Request(asset, { cache: 'reload', redirect: 'error' }))
    await cache.addAll(requests)
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys()
    await Promise.all(names.filter((name) => name.startsWith('stride-shell-') && name !== cacheName).map((name) => caches.delete(name)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return

  const isAppPage = request.mode === 'navigate'
    && (url.pathname === '/' || url.pathname === '/s' || url.pathname === indexPath)
  if (!isAppPage && !assetPaths.has(url.pathname)) return
  event.respondWith((async () => {
    const cache = await caches.open(cacheName)
    if (!isAppPage) return (await cache.match(url.pathname)) ?? fetch(request)

    // Give the network a chance to refresh the page or renew Codespaces access.
    try {
      const response = await fetch(request)
      if (response.status < 500) return response
      return (await cache.match(indexPath)) ?? response
    } catch (error) {
      const cachedPage = await cache.match(indexPath)
      if (cachedPage) return cachedPage
      throw error
    }
  })())
})
self.addEventListener('push', (event) => {
  if (!event.data) return
  let reminder
  try { reminder = event.data.json() } catch { return }
  if (!reminder || typeof reminder !== 'object') return
  const test = reminder.test === true
  const goalId = reminder.goalId
  if (!test && (!Number.isSafeInteger(goalId) || goalId < 1)) return
  event.waitUntil(self.registration.showNotification(test ? 'Stride test notification' : 'Stride study reminder', {
    body: test ? 'Notifications are working on this device.' : 'Your scheduled study session is due.',
    tag: test ? 'stride-test' : reminder.tag,
    data: { goalId: test ? null : goalId },
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const goalId = event.notification.data?.goalId
  const hash = Number.isSafeInteger(goalId) && goalId > 0 ? '#goal-' + goalId : '#overview'
  const destination = new URL('/' + hash, self.location.origin).href
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const exact = windows.find((client) => client.url === destination)
    if (exact) return exact.focus()
    return self.clients.openWindow(destination)
  })())
})
