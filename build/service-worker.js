/// <reference lib="webworker" />
// Wisch service worker. `build/vite-plugin-service-worker.ts` prepends
// `self.wischServiceWorker = { version, precache }` and writes this file to `/sw.js`.

const { version, precache, onUse } = self.wischServiceWorker
const CACHE = `wisch-${version}`
const SHELL = '/_shell.html'

self.addEventListener('install', event => {
  // Install only finishes once the whole app, including the Typst compiler
  // parts, is cached, so an active worker always means "works offline". The
  // page keeps running from the network meanwhile.
  event.waitUntil(fill())
})

self.addEventListener('activate', event => {
  // Activation only happens once no tab runs the previous version (no
  // skipWaiting), so deleting its cache cannot break a running page.
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('wisch-') && key !== CACHE) await caches.delete(key)
      }
      // Control the first visit's tab right away so its compiler fetches use the cache.
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', event => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  if (request.mode === 'navigate' && !url.pathname.startsWith('/assets/')) {
    // Every route renders from the same shell, and the cached shell matches the
    // cached assets. New versions arrive through a service worker update.
    event.respondWith(fromCache(SHELL, request))
  } else if (url.pathname.includes('wisch_core_bg')) {
    event.respondWith(cacheOnUse(url.pathname, request))
  } else if (url.pathname.startsWith('/assets/')) {
    // Hashed assets never change, so the cache is always right.
    event.respondWith(fromCache(url.pathname, request))
  }
})

async function fromCache(key, request) {
  const cache = await caches.open(CACHE)
  return (await cache.match(key)) ?? fetch(request)
}

/** For assets that are not precached: keep them once they have been asked for. */
async function cacheOnUse(key, request) {
  const cache = await caches.open(CACHE)
  const cached = await cache.match(key)
  if (cached) return cached
  const response = await fetch(request)
  // A full disk must not break a download that succeeded.
  if (response.ok) await cache.put(key, response.clone()).catch(() => {})
  return response
}

async function fill() {
  const cache = await caches.open(CACHE)
  // Take over what an older version cached on use and this one still serves,
  // before activation deletes the old cache.
  for (const path of onUse) {
    const used = await caches.match(path)
    if (used) await cache.put(path, used)
  }
  await Promise.all(
    precache.map(async path => {
      // Hashed assets from an older version are reused instead of downloaded again.
      const reused = path === SHELL ? undefined : await caches.match(path)
      if (reused) return cache.put(path, reused)
      const response = await fetch(path, { cache: path === SHELL ? 'no-cache' : 'default' })
      if (!response.ok) throw new Error(`Failed to precache ${path}: ${response.status}`)
      return cache.put(path, response)
    }),
  )
}
