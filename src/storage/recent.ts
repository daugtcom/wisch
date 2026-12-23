/** A folder the user picked, kept with its handle so it can be reopened after a restart. */
export interface RecentFolder {
  id: string
  /** The folder's name on disk. */
  name: string
  handle: FileSystemDirectoryHandle
  /** When it was last opened, in milliseconds since the epoch. */
  openedAt: number
}

/** How many folders are remembered; the least recently opened is forgotten first. */
const limit = 10
const storeName = 'folders'
let pending = Promise.resolve()

/** Keep the handle comparison and eviction decision atomic with respect to other mutations. */
function exclusive<T>(operation: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request('wisch:folders', operation)
  const result = pending.then(operation)
  pending = result.then(() => {}, () => {})
  return result
}

function openDatabase(): Promise<IDBDatabase> {
  const request = indexedDB.open('wisch-folders', 1)
  request.addEventListener('upgradeneeded', () => {
    request.result.createObjectStore(storeName, { keyPath: 'id' })
  })
  return done(request)
}

/** Runs `operation` in one transaction and resolves once it has committed. */
async function runTransaction<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => Promise<T>): Promise<T> {
  const database = await openDatabase()
  try {
    const transaction = database.transaction(storeName, mode)
    const committed = new Promise<void>((resolve, reject) => {
      transaction.addEventListener('complete', () => resolve())
      transaction.addEventListener('abort', () => reject(transaction.error ?? new DOMException('Transaction aborted', 'AbortError')))
    })
    const [result] = await Promise.all([operation(transaction.objectStore(storeName)), committed])
    return result
  } finally {
    database.close()
  }
}

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

/** Remembered folders, most recently opened first. */
export async function listRecentFolders(): Promise<RecentFolder[]> {
  const folders = await runTransaction('readonly', store => done(store.getAll() as IDBRequest<RecentFolder[]>))
  return folders.sort((a, b) => b.openedAt - a.openedAt)
}

export function recentFolder(id: string): Promise<RecentFolder | undefined> {
  return runTransaction('readonly', store => done(store.get(id) as IDBRequest<RecentFolder | undefined>))
}

/**
 * Remembers `handle` as opened now. A folder that is already remembered keeps
 * its id, so every tab and every later pick of it shares one workspace.
 */
export function rememberFolder(handle: FileSystemDirectoryHandle): Promise<RecentFolder> {
  return exclusive(() => rememberUnderLock(handle))
}

async function rememberUnderLock(handle: FileSystemDirectoryHandle): Promise<RecentFolder> {
  const folders = await listRecentFolders()
  let existing: RecentFolder | undefined
  for (const folder of folders) {
    if (await folder.handle.isSameEntry(handle)) {
      existing = folder
      break
    }
  }
  const folder: RecentFolder = { id: existing?.id ?? crypto.randomUUID(), name: handle.name, handle, openedAt: Date.now() }
  const stale = folders.filter(other => other.id !== folder.id).slice(limit - 1)
  await runTransaction('readwrite', async store => {
    store.put(folder)
    for (const other of stale) store.delete(other.id)
  })
  return folder
}

/** Marks a remembered folder as opened now. */
export async function touchFolder(id: string): Promise<RecentFolder | undefined> {
  return exclusive(() => runTransaction('readwrite', async store => {
    const folder = await done(store.get(id) as IDBRequest<RecentFolder | undefined>)
    if (!folder) return undefined
    const touched = { ...folder, openedAt: Date.now() }
    store.put(touched)
    return touched
  }))
}

export function forgetFolder(id: string): Promise<void> {
  return exclusive(() => runTransaction('readwrite', async store => {
    store.delete(id)
  }))
}
