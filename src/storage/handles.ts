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
  /** Workspace-relative path reserved for the storage provider's own metadata. */
  metadata?: string
  /**
   * Also report changes made outside the browser, such as by an editor, agent
   * or Git in a folder on disk. Other tabs are always reported.
   */
  outsideChanges?: OutsideChangeOptions
}

/** How a watched workspace notices changes made outside the browser. */
export interface OutsideChangeOptions {
  /** Use `FileSystemObserver` where the browser has it. Defaults to `true`. */
  observer?: boolean
  /** Milliseconds between checks of recently read or written files, while no observer runs. Defaults to 2000. */
  fileInterval?: number
  /** Milliseconds between checks of the whole tree, also as a safety net for the observer. Defaults to 30000. */
  treeInterval?: number
}

/** A file's size and modification time: the tag is only hashed again when they change. */
interface Stamp { size: number; modified: number }

/** A running check for outside changes, while the workspace has listeners. */
interface Detection {
  /** The files as last seen, by path. */
  known: Map<string, Stamp>
  stop: () => void
}

/** The minimal `FileSystemObserver` surface used here; the API is still experimental. */
interface ObserverRecord {
  type: 'appeared' | 'disappeared' | 'modified' | 'moved' | 'unknown' | 'errored'
  relativePathComponents: string[]
  changedHandle: FileSystemHandle | null
}
interface Observer {
  observe(handle: FileSystemDirectoryHandle, options: { recursive: boolean }): Promise<void>
  disconnect(): void
}
type ObserverConstructor = new (callback: (records: ObserverRecord[]) => void) => Observer

/** How many recently read or written files are polled for outside changes. */
const hotFiles = 8
/** Milliseconds without observer records before the reported files are checked. */
const observerSettle = 100

/** A normalized file path and the directory holding it, or `null` if that directory is missing. */
type Located = { path: string; name: string; parent: FileSystemDirectoryHandle | null }
/** `modified` is read once: WebKit reports the current time for a `File` whose file was removed. */
type Current = Snapshot | null
/** A file as read: the tag is the tag of exactly these bytes. */
interface Snapshot { file: File; modified: number; bytes: Uint8Array<ArrayBuffer>; versionTag: VersionTag }

/** Milliseconds between tries to read a file while another tab or program writes it. */
const readRetries = [10, 50, 200]

const permissionLost = { ok: false, error: { code: 'permission-lost' } } as const

/**
 * A storage provider over a File System Access directory handle, such as the
 * Origin Private File System or a folder the user picked. Writes and deletes
 * hold a Web Lock on `key`, so check-then-write is atomic across tabs, and are
 * announced on the BroadcastChannel `key` so other tabs' watchers report them.
 * With `outsideChanges`, watchers also report changes by other programs.
 */
export function openHandleWorkspace({ root, key, metadata, outsideChanges }: HandleWorkspaceOptions): StorageProvider {
  const listeners = new Set<StorageListener>()
  let channel: BroadcastChannel | undefined
  let detection: Detection | undefined
  let starting: Promise<Detection> | undefined
  // Recently read or written paths, oldest first: likely the open documents.
  const hot = new Set<string>()
  // Events are delivered one batch at a time, in order, so the last one for a path wins.
  let queue = Promise.resolve()

  const visible = (path: string) => !metadata || (path !== metadata && !path.startsWith(`${metadata}/`))

  function workspacePath(input: string): StorageResult<string> {
    const path = normalizePath(input)
    return path.ok && !visible(path.value) ? invalid(path.value) : path
  }

  /** Finds the directory holding `input`, without creating anything. */
  async function locate(input: string): Promise<StorageResult<Located>> {
    const normalized = workspacePath(input)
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
    if (listeners.size) return
    detection?.stop()
    detection = undefined
    channel?.close()
    channel = undefined
  }

  function touch(path: string) {
    hot.delete(path)
    hot.add(path)
    if (hot.size > hotFiles) hot.delete(hot.values().next().value!)
  }

  /** Records a file this provider or another tab changed, so a later scan does not report it again. */
  function remember(path: string, file: File | null) {
    if (!detection) return
    if (file) detection.known.set(path, stampOf(file))
    else detection.known.delete(path)
  }

  /** Starts checking for outside changes from the files as they are now. */
  async function detect(options: OutsideChangeOptions): Promise<Detection> {
    const { observer: useObserver = true, fileInterval = 2000, treeInterval = 30000 } = options
    const files = new Map<string, File>()
    await collect(await root(), '', files, visible)
    const known = new Map([...files].map(([path, file]) => [path, stampOf(file)]))
    const timers = [setInterval(() => scan(current, null), treeInterval)]
    let filePoll: ReturnType<typeof setInterval> | undefined
    let observer: Observer | undefined
    // Files the observer reported since the last scan, or `null` for the whole tree.
    let pending: Set<string> | null = new Set()
    let settling: ReturnType<typeof setTimeout> | undefined

    const recheck = () => {
      if (document.visibilityState === 'visible') scan(current, null)
    }
    const page = typeof document !== 'undefined'
    const pollFiles = () => {
      filePoll ??= setInterval(() => scan(current, [...hot]), fileInterval)
    }
    const current: Detection = {
      known,
      stop() {
        for (const timer of [...timers, filePoll]) clearInterval(timer)
        clearTimeout(settling)
        observer?.disconnect()
        if (!page) return
        removeEventListener('focus', recheck)
        document.removeEventListener('visibilitychange', recheck)
      },
    }

    // Events can be missed while the tab sleeps, so look again when the user comes back.
    if (page) {
      addEventListener('focus', recheck)
      document.addEventListener('visibilitychange', recheck)
    }

    const Observer = (globalThis as { FileSystemObserver?: ObserverConstructor }).FileSystemObserver
    if (useObserver && Observer) {
      // Records are only a hint to look again: their details are not trusted.
      const candidate = new Observer(records => {
        if (observer !== candidate) return
        if (records.some(record => record.type === 'errored')) {
          // The root moved or vanished, access ended, or the OS ran out of watches.
          candidate.disconnect()
          observer = undefined
          pollFiles()
          return scan(current, null)
        }
        for (const record of records) {
          const file = record.changedHandle?.kind === 'file' && record.type !== 'moved' && record.type !== 'unknown'
          if (!file) pending = null
          else pending?.add(record.relativePathComponents.join('/'))
        }
        // Programs write in steps, such as creating an empty file and then filling it: wait until they settle.
        clearTimeout(settling)
        settling = setTimeout(() => {
          scan(current, pending && [...pending])
          pending = new Set()
        }, observerSettle)
      })
      try {
        await candidate.observe(await root(), { recursive: true })
        observer = candidate
      } catch {
        candidate.disconnect()
      }
    }
    if (!observer) pollFiles()
    return current
  }

  /**
   * Compares the files at `paths`, or the whole tree if `null`, with the last
   * scan and reports the differences. Only changed files are hashed.
   */
  function scan(scanning: Detection, paths: string[] | null) {
    deliver(async () => {
      if (detection !== scanning) return []
      const { known } = scanning
      const files = new Map<string, File | null>()
      try {
        if (paths) {
          for (const path of paths) {
            const located = await locate(path)
            if (located.ok) files.set(located.value.path, await statFile(located.value))
          }
        } else {
          await collect(await root(), '', files, visible)
          for (const path of known.keys()) if (!files.has(path)) files.set(path, null)
        }
      } catch (error) {
        // The root folder is gone or moved: nothing to compare until it is back.
        if (isError(error, 'NotFoundError')) return []
        throw error
      }

      const events: StorageEvent[] = []
      for (const [path, file] of files) {
        const before = known.get(path)
        if (!file) {
          if (!before) continue
          known.delete(path)
          events.push({ type: 'deleted', path })
          continue
        }
        const stamp = stampOf(file)
        if (before && before.size === stamp.size && before.modified === stamp.modified) continue
        let versionTag: VersionTag
        try {
          versionTag = await tagOf(file)
        } catch (error) {
          // Changed again while hashing: the next scan picks it up.
          if (isChanging(error) || isError(error, 'NotFoundError')) continue
          throw error
        }
        known.set(path, stamp)
        events.push({ type: before ? 'changed' : 'created', path, versionTag })
      }
      return events
    })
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
        const located = await locate(notice.path)
        if (!located.ok) continue
        const current = await currentFile(located.value)
        if (!current.ok) continue
        const { path } = located.value
        remember(path, current.value?.file ?? null)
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
      await walk(await root(), '', entries, visible)
      return { ok: true, value: entries }
    }),

    read: path => guard(async () => {
      const located = await locate(path)
      if (!located.ok) return located
      const current = await currentFile(located.value)
      if (!current.ok) return current
      if (!current.value) return notFound(located.value.path)
      touch(located.value.path)
      const { bytes, versionTag } = current.value
      return { ok: true, value: { bytes, versionTag } }
    }),

    write: (path, bytes, expected) => guard(() => {
      const content = bytes.slice()
      // Locate under the lock: another tab may create or remove directories until then.
      return exclusive(async () => {
        const located = await locate(path)
        if (!located.ok) return located
        const { path: normalized, name } = located.value
        const current = await currentFile(located.value)
        if (!current.ok) return current
        const before = current.value
        const conflict = check(normalized, before, expected)
        if (conflict) return conflict

        const handle = await (await directory(await root(), normalized, true)).getFileHandle(name, { create: true })
        // The state just checked; a new file is the empty one `getFileHandle` created.
        let written = await writeFile(handle, content, before ? { size: before.file.size, modified: before.modified } : stampOf(await handle.getFile()))
        if (written.ok && written.versionTag === before?.versionTag) {
          // Identical content within the same timestamp kept the old tag: write again once the clock moved on.
          await clockPast(before.modified)
          written = await writeFile(handle, content, stampOf(written.file))
          if (written.ok && written.versionTag === before.versionTag) throw new Error(`The file clock did not advance for ${normalized}`)
        }
        if (!written.ok) {
          const actualVersionTag = written.file ? (await snapshot(handle)).versionTag : null
          return { ok: false, error: { code: 'conflict', path: normalized, actualVersionTag } } as const
        }

        touch(normalized)
        remember(normalized, written.file)
        announce({ type: before ? 'changed' : 'created', path: normalized, versionTag: written.versionTag })
        return { ok: true, value: written.versionTag }
      })
    }),

    mkdir: path => guard(() => exclusive(async () => {
      const normalized = workspacePath(path)
      if (!normalized.ok) return normalized
      const key = normalized.value
      try {
        // Creating the missing parents of `key/x` creates `key` itself as a directory.
        await directory(await root(), `${key}/x`, true)
        return { ok: true, value: undefined } as const
      } catch (error) {
        if (isError(error, 'TypeMismatchError')) return invalid(key)
        throw error
      }
    })),

    deleteDirectory: path => guard(() => exclusive(async () => {
      const located = await locate(path)
      if (!located.ok) return located
      const { path: normalized, name, parent } = located.value
      if (!parent) return notFound(normalized)
      try {
        const handle = await parent.getDirectoryHandle(name)
        for await (const child of handle.values()) {
          if (!isSwapFile(child)) {
            return { ok: false, error: { code: 'conflict', path: normalized, actualVersionTag: null } } as const
          }
        }
        await parent.removeEntry(name)
        return { ok: true, value: undefined } as const
      } catch (error) {
        if (isError(error, 'TypeMismatchError')) return invalid(normalized)
        if (isError(error, 'NotFoundError')) return notFound(normalized)
        throw error
      }
    })),

    delete: (path, expected) => guard(() =>
      exclusive(async () => {
        const located = await locate(path)
        if (!located.ok) return located
        const { path: normalized, name, parent } = located.value
        const current = await currentFile(located.value)
        if (!current.ok) return current
        const before = current.value
        if (expected === undefined && !before) return notFound(normalized)
        const conflict = check(normalized, before, expected)
        if (conflict) return conflict

        // As with writes, a change by another program between the check and here is lost.
        await parent!.removeEntry(name)
        // A file recreated with the same content must get a later timestamp, so a different tag.
        await clockPast(before!.modified)
        hot.delete(normalized)
        remember(normalized, null)
        announce({ type: 'deleted', path: normalized })
        return { ok: true, value: undefined }
      }),
    ),

    watch: listener => guard(async () => {
      await root()
      if (outsideChanges && !detection) {
        // Concurrent first watchers share one start, which records the files as they are now.
        starting ??= detect(outsideChanges).finally(() => { starting = undefined })
        const started = await starting
        if (!detection) detection = started
        else if (detection !== started) started.stop()
      }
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
    return { ok: true, value: await snapshot(await parent.getFileHandle(name)) }
  } catch (error) {
    if (isError(error, 'TypeMismatchError')) return invalid(path)
    if (isError(error, 'NotFoundError')) return { ok: true, value: null }
    throw error
  }
}

/**
 * Writes `content` unless the file no longer matches `base`, the state the
 * caller checked. Returns the file as it was found on a mismatch.
 */
async function writeFile(handle: FileSystemFileHandle, content: Uint8Array<ArrayBuffer>, base: Stamp) {
  const writable = await handle.createWritable()
  try {
    await writable.write(content)
    // The write is staged until close(), so check again before it replaces the file.
    // There is no compare-and-swap in the File System Access API: a change by
    // another program between this check and close() is still overwritten.
    // Tabs on this workspace hold the Web Lock and never race each other here.
    const now = await handle.getFile().catch((error: unknown) => {
      if (isError(error, 'NotFoundError')) return null
      throw error
    })
    if (!now || now.size !== base.size || now.lastModified !== base.modified) {
      await writable.abort()
      return { ok: false, file: now } as const
    }
    await writable.close()
  } catch (error) {
    await writable.abort().catch(() => {})
    throw error
  }
  const file = await handle.getFile()
  return { ok: true, file, versionTag: await tagOf(file, content) } as const
}

function check(path: string, current: Current, expected: VersionTag | null | undefined) {
  const actualVersionTag = current?.versionTag ?? null
  if (expected === undefined || expected === actualVersionTag) return undefined
  return { ok: false, error: { code: 'conflict', path, actualVersionTag } } as const
}

async function walk(directory: FileSystemDirectoryHandle, prefix: string, entries: StorageEntry[], visible: (path: string) => boolean) {
  for await (const handle of directory.values()) {
    if (isSwapFile(handle)) continue
    const path = prefix + handle.name
    if (!visible(path)) continue
    if (handle.kind === 'directory') {
      entries.push({ kind: 'directory', path })
      await walk(handle, `${path}/`, entries, visible)
    } else {
      try {
        const { file, versionTag } = await snapshot(handle)
        entries.push({ kind: 'file', path, size: file.size, versionTag })
      } catch (error) {
        // Removed while listing.
        if (!isError(error, 'NotFoundError')) throw error
      }
    }
  }
}

/**
 * Reads a file, again if it changes underneath the read. The spec calls that
 * `NotReadableError`; Firefox rejects with `AbortError`.
 */
async function snapshot(handle: FileSystemFileHandle): Promise<Snapshot> {
  for (let attempt = 0; ; attempt++) {
    const file = await handle.getFile()
    const modified = file.lastModified
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      return { file, modified, bytes, versionTag: await tagOf(file, bytes) }
    } catch (error) {
      if (!isChanging(error) || attempt >= readRetries.length) throw error
      await new Promise(resolve => setTimeout(resolve, readRetries[attempt]))
    }
  }
}

function isChanging(error: unknown) {
  return isError(error, 'NotReadableError') || isError(error, 'AbortError')
}

/** Every file below `directory` by path, skipping entries that vanish while walking. */
async function collect(directory: FileSystemDirectoryHandle, prefix: string, files: Map<string, File | null>, visible: (path: string) => boolean) {
  for await (const handle of directory.values()) {
    if (isSwapFile(handle)) continue
    const path = prefix + handle.name
    if (!visible(path)) continue
    try {
      if (handle.kind === 'directory') await collect(handle, `${path}/`, files, visible)
      else files.set(path, await handle.getFile())
    } catch (error) {
      if (!isError(error, 'NotFoundError')) throw error
    }
  }
}

/** The file at `located` without hashing it, `null` if it is missing or not a file. */
async function statFile({ name, parent }: Located) {
  if (!parent) return null
  try {
    return await (await parent.getFileHandle(name)).getFile()
  } catch (error) {
    if (isError(error, 'NotFoundError') || isError(error, 'TypeMismatchError')) return null
    throw error
  }
}

/** Chrome stages writes to a folder on disk in a `<name>.crswap` file next to it. */
function isSwapFile(handle: FileSystemHandle) {
  return handle.kind === 'file' && handle.name.endsWith('.crswap')
}

function stampOf(file: File): Stamp {
  return { size: file.size, modified: file.lastModified }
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
