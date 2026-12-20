export interface Directory extends FileSystemDirectoryHandle {
  queryPermission(options: { mode: 'readwrite' }): Promise<PermissionState>
  requestPermission(options: { mode: 'readwrite' }): Promise<PermissionState>
}

interface Observer {
  observe(directory: Directory, options: { recursive: boolean }): Promise<void>
  disconnect(): void
}

declare global {
  interface Window {
    showDirectoryPicker?: (options: { mode: 'readwrite' }) => Promise<Directory>
    FileSystemObserver?: new (callback: (records: { type: string }[]) => void) => Observer
  }
}

export function includeEntry(kind: FileSystemHandleKind, name: string) {
  return kind === 'directory'
    ? !name.startsWith('.') && name !== 'node_modules'
    : /\.md$/i.test(name)
}

export async function list(directory: FileSystemDirectoryHandle, prefix = ''): Promise<string[]> {
  const paths: string[] = []
  for await (const entry of directory.values()) {
    if (!includeEntry(entry.kind, entry.name)) continue
    const path = prefix + entry.name
    if (entry.kind === 'directory') {
      paths.push(...await list(await directory.getDirectoryHandle(entry.name), `${path}/`))
    } else {
      paths.push(path)
    }
  }
  return paths.sort()
}

async function locate(directory: FileSystemDirectoryHandle, path: string) {
  const parts = path.split('/')
  const name = parts.pop()!
  for (const part of parts) directory = await directory.getDirectoryHandle(part)
  return { parent: directory, name }
}

/** Content hash of a file. lastModified and size only decide when to hash again. */
export async function version(bytes: BufferSource) {
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
}

export type Snapshot = { text: string; tag: string; stamp: string }
/** An open file. A null base is a file Wisch is about to create. */
export type Draft = { path: string; text: string; base: Snapshot | null }

/** Compares a draft with the file on disk after a change outside Wisch. */
export function change(draft: Draft, disk: Snapshot | null) {
  if (disk?.tag === draft.base?.tag) return 'unchanged'
  if (draft.text === draft.base?.text || draft.text === disk?.text) return 'reload'
  return 'conflict'
}

export function copyPath(path: string) {
  return path.replace(/(\.md)?$/i, ' (Wisch)$1')
}

export async function read(root: Directory, path: string, cached?: Snapshot): Promise<Snapshot | null> {
  try {
    const { parent, name } = await locate(root, path)
    const file = await (await parent.getFileHandle(name)).getFile()
    const stamp = `${file.lastModified}:${file.size}`
    if (cached?.stamp === stamp) return cached
    const bytes = await file.arrayBuffer()
    return { stamp, tag: await version(bytes), text: new TextDecoder().decode(bytes) }
  } catch (error) {
    if (error instanceof DOMException && ['NotFoundError', 'TypeMismatchError'].includes(error.name)) return null
    throw error
  }
}

/**
 * Writes the draft only if the file on disk still matches its base. The check runs
 * again after the bytes are staged, right before close() swaps them in, so only a
 * write landing between that check and the swap can still be lost.
 */
export async function save(root: Directory, draft: Draft): Promise<{ saved: Draft } | { conflict: Snapshot | null }> {
  const expected = (disk: Snapshot | null) => disk?.tag === draft.base?.tag
  const before = await read(root, draft.path)
  if (!expected(before)) return { conflict: before }
  const { parent, name } = await locate(root, draft.path)
  const create = !before
  const writer = await (await parent.getFileHandle(name, { create })).createWritable()
  try {
    const bytes = new TextEncoder().encode(draft.text)
    await writer.write(bytes)
    const disk = await read(root, draft.path)
    // Creating the handle already left an empty file behind.
    if (create ? disk?.tag !== await version(new Uint8Array()) : !expected(disk)) {
      await writer.abort()
      return { conflict: disk }
    }
    await writer.close()
    const tag = await version(bytes)
    const after = await read(root, draft.path)
    // Keep the stamp only if nobody wrote after us, so the next poll hashes again.
    const base = { text: draft.text, tag, stamp: after?.tag === tag ? after.stamp : '' }
    return { saved: { path: draft.path, text: draft.text, base } }
  } catch (error) {
    await writer.abort().catch(() => {})
    if (create) await parent.removeEntry(name).catch(() => {})
    throw error
  }
}

export function watch(root: Directory, refresh: (poll: boolean) => Promise<void>) {
  let stopped = false
  let timer: number | undefined
  let observer: Observer | undefined
  let running = false
  let pending = false
  async function check(poll = false) {
    if (stopped) return
    if (running) {
      if (!poll) pending = true
      return
    }
    running = true
    try {
      await refresh(poll)
    } finally {
      running = false
      if (pending) {
        pending = false
        void check()
      }
    }
  }
  function fallback() {
    observer?.disconnect()
    if (!stopped && !timer) timer = window.setInterval(() => check(true), 1500)
  }
  try {
    if (window.FileSystemObserver) {
      observer = new window.FileSystemObserver(records => {
        // Errored: the folder moved, permission was revoked or the OS ran out of watches.
        if (records.some(record => record.type === 'errored')) fallback()
        void check()
      })
      observer.observe(root, { recursive: true }).then(() => {
        if (stopped) observer?.disconnect()
        else void check()
      }, fallback)
    } else fallback()
  } catch {
    fallback()
  }
  // Observers can miss events while the tab sleeps; check again when it returns.
  const focus = () => void check()
  window.addEventListener('focus', focus)
  return () => {
    stopped = true
    observer?.disconnect()
    clearInterval(timer)
    window.removeEventListener('focus', focus)
  }
}
