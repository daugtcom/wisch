import type { Directory, Draft } from './folder'

export type Workspace = { root: Directory; key: string }

export function workspace(next?: Workspace): Promise<Workspace | undefined> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('wisch-folder-spike', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('folders')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('folders', next ? 'readwrite' : 'readonly')
      const store = tx.objectStore('folders')
      tx.onabort = () => reject(tx.error)
      try {
        if (next) store.put(next, 'last')
        const last = store.get('last')
        tx.oncomplete = () => resolve(last.result)
      } catch (error) {
        reject(error)
      } finally {
        db.close()
      }
    }
  })
}

export function recover({ key }: Workspace): Draft | null {
  return JSON.parse(localStorage.getItem(key) ?? 'null')
}

export function remember({ key }: Workspace, draft: Draft | null) {
  if (draft && draft.text !== draft.base?.text) localStorage.setItem(key, JSON.stringify(draft))
  else localStorage.removeItem(key)
}
