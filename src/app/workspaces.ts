import type { StorageProvider } from '../core/storage'
import { openHandleWorkspace, openOpfsWorkspace } from '../storage'
import { MemoryWorkspace } from '../core/storage/memory'

/** The one browser workspace for now; folders get `folder-<uuid>` ids. */
export const BROWSER_WORKSPACE = 'browser'
const OPFS_NAME = 'default'

/** The tab's in-memory fallback, shared by the start screen and the editor. */
let privateWorkspace: MemoryWorkspace | undefined

export type Opened =
  | { status: 'ready'; provider: StorageProvider; name: string }
  | { status: 'needs-permission'; name: string; grant: () => Promise<Opened> }
  | { status: 'missing' }
  | { status: 'private'; provider: StorageProvider; name: string }

type DirectoryPicker = (options?: { mode?: 'read' | 'readwrite'; id?: string }) => Promise<FileSystemDirectoryHandle>
type PermissionHandle = FileSystemDirectoryHandle & {
  queryPermission(options: { mode: 'readwrite' }): Promise<PermissionState>
  requestPermission(options: { mode: 'readwrite' }): Promise<PermissionState>
}

/** Folder workspaces need the File System Access API: desktop Chrome and Edge. */
export function canOpenFolders() {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window
}

export function workspaceName(id: string) {
  return id === BROWSER_WORKSPACE ? 'This browser' : undefined
}

/** Asks for a folder and remembers its handle. Returns `undefined` when the user cancels. */
export async function pickFolder(): Promise<{ id: string; name: string } | undefined> {
  const picker = (window as unknown as { showDirectoryPicker: DirectoryPicker }).showDirectoryPicker
  let handle: FileSystemDirectoryHandle
  try {
    handle = await picker({ mode: 'readwrite', id: 'wisch' })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return undefined
    throw error
  }
  const existing = await findHandle(handle)
  const id = existing ?? `folder-${crypto.randomUUID()}`
  await putHandle(id, handle)
  return { id, name: handle.name }
}

/** In-memory fallback used when browser storage is unavailable (e.g. private windows). */
let privateWorkspace: MemoryWorkspace | undefined

export async function openWorkspace(id: string): Promise<Opened> {
  if (id === BROWSER_WORKSPACE) {
    try {
      const provider = openOpfsWorkspace(OPFS_NAME)
      // Providers report failures as results, not exceptions; surface them at open time.
      const listed = await provider.list()
      if (!listed.ok) throw new Error(listed.error.code)
      return { status: 'ready', provider, name: 'This browser' }
    } catch {
      // Private window or other context where the Origin Private File System
      // is unavailable: fall back to an in-memory workspace. Documents work,
      // but nothing is persisted when the tab closes.
      // One shared in-memory workspace per tab, so documents survive navigating between screens.
      privateWorkspace ??= new MemoryWorkspace()
      return { status: 'private', provider: privateWorkspace.open(), name: 'This browser' }
    }
  }
  const handle = await getHandle(id) as PermissionHandle | undefined
  if (!handle) return { status: 'missing' }
  const ready = (): Opened => ({
    status: 'ready',
    name: handle.name,
    provider: openHandleWorkspace({ root: async () => handle, key: `wisch:${id}` }),
  })
  if (await handle.queryPermission({ mode: 'readwrite' }) === 'granted') return ready()
  return {
    status: 'needs-permission',
    name: handle.name,
    // Must run inside a click: browsers only prompt for permission after a user gesture.
    grant: async () => {
      const state = await handle.requestPermission({ mode: 'readwrite' })
      return state === 'granted' ? ready() : openWorkspace(id)
    },
  }
}

// Folder handles survive reloads only in IndexedDB.
const DB = 'wisch-app'
const STORE = 'folders'

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function transact<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database()
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = run(db.transaction(STORE, mode).objectStore(STORE))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  } finally {
    db.close()
  }
}

function getHandle(id: string) {
  return transact<FileSystemDirectoryHandle | undefined>('readonly', store => store.get(id))
}

function putHandle(id: string, handle: FileSystemDirectoryHandle) {
  return transact('readwrite', store => store.put(handle, id))
}

/** The id of a remembered handle for the same folder, so reopening it keeps its recents. */
async function findHandle(handle: FileSystemDirectoryHandle) {
  const keys = await transact<IDBValidKey[]>('readonly', store => store.getAllKeys())
  for (const key of keys) {
    const known = await getHandle(String(key))
    if (known && await known.isSameEntry(handle)) return String(key)
  }
  return undefined
}
