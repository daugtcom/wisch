import { normalizePath } from '../core/storage'
import type {
  StorageEntry, StorageEvent, StorageListener, StorageProvider, StorageResult, VersionTag,
} from '../core/storage'

/**
 * Posted on the workspace's BroadcastChannel after a change. Receivers re-read
 * the file, so a notice only names the path and what the sender did.
 */
export interface ChangeNotice {
  type: StorageEvent['type']
  path: string
}

export interface HandleWorkspaceOptions {
  /** Resolves the workspace's root directory. Called for every operation. */
  root: () => Promise<FileSystemDirectoryHandle>
  /** Names the Web Lock and the BroadcastChannel shared by every tab on this workspace. */
  key: string
}

/** A normalized file path and the directory holding it, or `null` if that directory is missing. */
type Located = { path: string; name: string; parent: FileSystemDirectoryHandle | null }
/** `modified` is read once: WebKit reports the current time for a `File` whose file was removed. */
type Current = { file: File; modified: number; versionTag: VersionTag } | null

const permissionLost = { ok: false, error: { code: 'permission-lost' } } as const

/**
 * A storage provider over a File System Access directory handle, such as the
 * Origin Private File System or a folder the user picked. Writes and deletes
 * hold a Web Lock on `key`, so check-then-write is atomic across tabs, and are
 * announced on the BroadcastChannel `key` so other tabs' watchers report them.
 */
export function openHandleWorkspace({ root, key }: HandleWorkspaceOptions): StorageProvider {
  const listeners = new Set<StorageListener>()
  let channel: BroadcastChannel | undefined
  // Events are delivered one batch at a time, in order, so the last one for a path wins.
  let queue = Promise.resolve()

  function deliver(produce: () => Promise<StorageEvent[]>) {
    queue = queue.then(async () => {
      let results: StorageResult<StorageEvent>[]
      try {
        results = (await produce()).map(value => ({ ok: true, value }))
      } catch (error) {
        if (!isPermissionError(error)) throw error
        results = [permissionLost]
      }
      for (const result of results) {
        // Copy: unsubscribing below mutates the set while we iterate.
        // oxlint-disable-next-line unicorn/no-useless-spread
        for (const listener of [...listeners]) {
          if (!listeners.has(listener)) continue
          if (!result.ok) unsubscribe(listener)
          try {
            listener(result.ok ? { ok: true, value: { ...result.value } } : result)
          } catch (error) {
            reportError(error)
          }
        }
      }
    }).catch(reportError)
  }

  function unsubscribe(listener: StorageListener) {
    listeners.delete(listener)
    if (listeners.size || !channel) return
    channel.close()
    channel = undefined
  }

  /** Reports this provider's own change here and in every other tab. */
  function announce(event: StorageEvent) {
    if (listeners.size) deliver(async () => [event])
    const notices: ChangeNotice[] = [{ type: event.type, path: event.path }]
    if (channel) return channel.postMessage(notices)
    const sender = new BroadcastChannel(key)
    sender.postMessage(notices)
    sender.close()
  }

  /** Reports another tab's changes as the files stand now, which may be newer than the notice. */
  function receive(notices: ChangeNotice[]) {
    deliver(async () => {
      const events: StorageEvent[] = []
      for (const notice of notices) {
        const located = await locate(root, notice.path)
        if (!located.ok) continue
        const current = await currentFile(located.value)
        if (!current.ok) continue
        const { path } = located.value
        if (!current.value) events.push({ type: 'deleted', path })
        else events.push({ type: notice.type === 'deleted' ? 'created' : notice.type, path, versionTag: current.value.versionTag })
      }
      return events
    })
  }

  function exclusive<T>(operation: () => Promise<T>): Promise<T> {
    return navigator.locks.request(key, operation)
  }

  return {
    list: () => guard(async () => {
      const entries: StorageEntry[] = []
      await walk(await root(), '', entries)
      return { ok: true, value: entries }
    }),

    read: path => guard(async () => {
      const located = await locate(root, path)
      if (!located.ok) return located
      const current = await currentFile(located.value)
      if (!current.ok) return current
      if (!current.value) return notFound(located.value.path)
      const bytes = new Uint8Array(await current.value.file.arrayBuffer())
      return { ok: true, value: { bytes, versionTag: current.value.versionTag } }
    }),

    write: (path, bytes, expected) => guard(() => {
      const content = bytes.slice()
      // Locate under the lock: another tab may create or remove directories until then.
      return exclusive(async () => {
        const located = await locate(root, path)
        if (!located.ok) return located
        const { path: normalized, name } = located.value
        const current = await currentFile(located.value)
        if (!current.ok) return current
        const before = current.value
        const conflict = check(normalized, before, expected)
        if (conflict) return conflict

        const handle = await (await directory(await root(), normalized, true)).getFileHandle(name, { create: true })
        let versionTag = await writeFile(handle, content)
        if (versionTag === before?.versionTag) {
          // Identical content within the same timestamp kept the old tag: write again once the clock moved on.
          await clockPast(before.modified)
          versionTag = await writeFile(handle, content)
          if (versionTag === before.versionTag) throw new Error(`The file clock did not advance for ${normalized}`)
        }

        announce({ type: before ? 'changed' : 'created', path: normalized, versionTag })
        return { ok: true, value: versionTag }
      })
    }),

    delete: (path, expected) => guard(() =>
      exclusive(async () => {
        const located = await locate(root, path)
        if (!located.ok) return located
        const { path: normalized, name, parent } = located.value
        const current = await currentFile(located.value)
        if (!current.ok) return current
        const before = current.value
        if (expected === undefined && !before) return notFound(normalized)
        const conflict = check(normalized, before, expected)
        if (conflict) return conflict

        await parent!.removeEntry(name)
        // A file recreated with the same content must get a later timestamp, so a different tag.
        await clockPast(before!.modified)
        announce({ type: 'deleted', path: normalized })
        return { ok: true, value: undefined }
      }),
    ),

    watch: listener => guard(async () => {
      await root()
      // Wrap so the same listener can subscribe twice and unsubscribe independently.
      const subscription: StorageListener = event => listener(event)
      listeners.add(subscription)
      if (!channel) {
        channel = new BroadcastChannel(key)
        channel.onmessage = ({ data }: MessageEvent<ChangeNotice[]>) => receive(data)
      }
      return { ok: true, value: () => unsubscribe(subscription) }
    }),
  }
}

/** Normalizes `input` and finds the directory that holds it, without creating anything. */
async function locate(root: () => Promise<FileSystemDirectoryHandle>, input: string): Promise<StorageResult<Located>> {
  const normalized = normalizePath(input)
  if (!normalized.ok) return normalized
  const path = normalized.value
  const name = path.slice(path.lastIndexOf('/') + 1)
  try {
    return { ok: true, value: { path, name, parent: await directory(await root(), path, false) } }
  } catch (error) {
    if (isError(error, 'TypeMismatchError')) return invalid(path)
    if (isError(error, 'NotFoundError')) return { ok: true, value: { path, name, parent: null } }
    throw error
  }
}

/** The directory containing `path`, optionally creating missing directories on the way. */
async function directory(root: FileSystemDirectoryHandle, path: string, create: boolean) {
  const parts = path.split('/')
  parts.pop()
  let handle = root
  for (const part of parts) handle = await handle.getDirectoryHandle(part, { create })
  return handle
}

/** The file at `located`, `null` if it is missing, `invalid-path` if it is a directory. */
async function currentFile({ path, name, parent }: Located): Promise<StorageResult<Current>> {
  if (!parent) return { ok: true, value: null }
  try {
    const file = await (await parent.getFileHandle(name)).getFile()
    return { ok: true, value: { file, modified: file.lastModified, versionTag: await tagOf(file) } }
  } catch (error) {
    if (isError(error, 'TypeMismatchError')) return invalid(path)
    if (isError(error, 'NotFoundError')) return { ok: true, value: null }
    throw error
  }
}

async function writeFile(handle: FileSystemFileHandle, content: Uint8Array<ArrayBuffer>) {
  const writable = await handle.createWritable()
  await writable.write(content)
  await writable.close()
  return tagOf(await handle.getFile(), content)
}

function check(path: string, current: Current, expected: VersionTag | null | undefined) {
  const actualVersionTag = current?.versionTag ?? null
  if (expected === undefined || expected === actualVersionTag) return undefined
  return { ok: false, error: { code: 'conflict', path, actualVersionTag } } as const
}

async function walk(directory: FileSystemDirectoryHandle, prefix: string, entries: StorageEntry[]) {
  for await (const handle of directory.values()) {
    const path = prefix + handle.name
    if (handle.kind === 'directory') {
      entries.push({ kind: 'directory', path })
      await walk(handle, `${path}/`, entries)
    } else {
      const file = await handle.getFile()
      entries.push({ kind: 'file', path, size: file.size, versionTag: await tagOf(file) })
    }
  }
}

/**
 * SHA-256 of the content plus the modification time: the hash catches every
 * content change, the time tells identical rewrites and recreations apart.
 */
async function tagOf(file: File, content?: Uint8Array<ArrayBuffer>): Promise<VersionTag> {
  const digest = await crypto.subtle.digest('SHA-256', content ?? await file.arrayBuffer())
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hash}-${file.lastModified.toString(36)}`
}

/** Maps errors that end access to `permission-lost`; anything unexpected still throws. */
async function guard<T>(operation: () => Promise<StorageResult<T>>): Promise<StorageResult<T>> {
  try {
    return await operation()
  } catch (error) {
    if (isPermissionError(error)) return permissionLost
    throw error
  }
}

function isPermissionError(error: unknown) {
  return isError(error, 'NotAllowedError') || isError(error, 'SecurityError')
}

function isError(error: unknown, name: string) {
  return error instanceof DOMException && error.name === name
}

/**
 * Waits until a file written now gets a later timestamp than `modified`.
 * WebKit stores whole seconds, so a whole-second stamp waits for the next second.
 */
async function clockPast(modified: number) {
  const wait = modified + (modified % 1000 ? 1 : 1000) - Date.now()
  if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait))
}

function invalid(path: string) {
  return { ok: false, error: { code: 'invalid-path', path } } as const
}

function notFound(path: string) {
  return { ok: false, error: { code: 'not-found', path } } as const
}
