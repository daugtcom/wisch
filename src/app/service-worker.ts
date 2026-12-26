/**
 * Registers `/sw.js`, which makes Wisch work offline after the first visit.
 * Only production builds have a worker; dev never registers one. Registration
 * waits for the page to load so caching the compiler does not compete with the
 * first paint.
 */
export function registerServiceWorker() {
  // `wisch ui` is served from this computer and needs no offline cache.
  if (!import.meta.env.PROD || import.meta.env.MODE === 'ui' || !('serviceWorker' in navigator)) return
  if (document.readyState === 'complete') register()
  else window.addEventListener('load', register, { once: true })
}

function register() {
  // A failed registration only means no offline support; the app works as is.
  navigator.serviceWorker.register('/sw.js').catch(() => {})
}
