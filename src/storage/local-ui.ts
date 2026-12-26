/**
 * The page's side of `wisch ui`: its session with the local server, and which
 * folder that is.
 */

/** Whether this is the web app inside `wisch ui` (`vite build --mode ui`). */
export const LOCAL_UI = import.meta.env.MODE === 'ui'

const TOKEN = 'wisch:ui-token'

/** The token from the address, which the server accepts once. */
let bootstrap: string | null = null
/** Fixed for the life of the page, so late writes stay with their folder. */
let folder = ''

const tokenIn = (url: string) => new URLSearchParams(new URL(url).hash.slice(1)).get('token')

/**
 * Takes the token out of the address bar. A tab that is given a new address
 * which differs only after the `#` is not loaded again by the browser, so
 * that is done here.
 */
export function captureToken() {
  bootstrap = tokenIn(location.href)
  if (bootstrap) history.replaceState(history.state, '', location.pathname + location.search)
  addEventListener('hashchange', (event: HashChangeEvent) => {
    if (!tokenIn(event.newURL)) return
    history.replaceState(history.state, '', event.newURL)
    location.reload()
  })
}

let session: Promise<boolean> | undefined

/**
 * Trades the token from the address for this tab's session token, or checks
 * the one the tab already has. Resolves to `false` if the tab has no access.
 */
export function startSession(): Promise<boolean> {
  session ??= (async () => {
    // The address first: it is newer than what the tab kept.
    for (const token of [bootstrap, sessionStorage.getItem(TOKEN)]) {
      if (!token) continue
      const response = await fetch('/api/session', { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
        .catch(() => null)
      if (!response?.ok) continue
      const answer = await response.json() as { token: string; folder: string }
      sessionStorage.setItem(TOKEN, answer.token)
      folder = answer.folder
      return true
    }
    return false
  })()
  return session
}

export function localToken() {
  return sessionStorage.getItem(TOKEN) ?? ''
}

/**
 * The `localStorage` key for something kept by file path. Runs of `wisch ui`
 * can share a port, and so the storage, while serving different folders.
 */
export function storageKey(name: string) {
  return LOCAL_UI ? `wisch:folder:${folder}:${name}` : `wisch:${name}`
}
