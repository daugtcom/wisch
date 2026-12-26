/**
 * The storage of `wisch ui`: a folder on this computer behind the loopback API
 * of the `wisch` program. Only the `ui` build of the web app imports this; the
 * hosted website never talks to a local server.
 */
import { normalizePath } from '../core/storage/provider'
import type {
  StorageEntry, StorageError, StorageEvent, StorageListener, StorageProvider, StorageResult, VersionTag,
} from '../core/storage/provider'

export interface HttpWorkspaceOptions {
  /** The token from the address `wisch ui` printed. */
  token: string
  /** The server's origin; empty for the page's own. */
  base?: string
  /** Milliseconds between checks for changes while something watches. */
  pollInterval?: number
  fetch?: (url: string, init: RequestInit) => Promise<Response>
}

interface Listing { entries: StorageEntry[]; skipped: string[] }
type Params = Record<string, string>

const lost = { ok: false, error: { code: 'permission-lost' } } as const

const nothing = async () => undefined

/** The server's limit, checked here too: it cuts a too large upload off. */
const MAX_FILE = 64 * 1024 * 1024

/** Normalizes `path` before sending it, so errors name it as other providers do. */
async function at<T>(path: string, operation: (file: string) => Promise<StorageResult<T>>) {
  const normalized = normalizePath(path)
  return normalized.ok ? operation(normalized.value) : normalized
}

export function openHttpWorkspace({
  token, base = '', pollInterval = 1000, fetch: send = (url, init) => fetch(url, init),
}: HttpWorkspaceOptions): StorageProvider {
  const listeners = new Set<StorageListener>()
  /** The files as last reported to the listeners. */
  let known = new Map<string, VersionTag>()
  let timer: ReturnType<typeof setTimeout> | undefined
  // Checks run one at a time, so an older listing never overrides a newer one.
  let queue: Promise<unknown> = Promise.resolve()

  async function request<T>(
    operation: string, params: Params, value: (response: Response) => Promise<T>, body?: Uint8Array<ArrayBuffer>,
  ): Promise<StorageResult<T>> {
    let response: Response
    try {
      response = await send(`${base}/api/${operation}?${new URLSearchParams(params)}`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}` }, body,
      })
    } catch {
      // `wisch ui` was stopped.
      return lost
    }
    // Another run of `wisch ui` took the port: this tab's token is no longer good.
    if (response.status === 401 || response.status === 403) return lost
    if (response.ok) return { ok: true, value: await value(response) }
    if (response.status === 422) return { ok: false, error: (await response.json() as { error: StorageError }).error }
    const failure = await response.json().catch(() => null) as { message?: string } | null
    throw new Error(failure?.message ?? `The local folder answered ${response.status}`)
  }

  const listing = () => request('list', {}, response => response.json() as Promise<Listing>)

  function filesOf({ entries, skipped }: Listing) {
    const files = new Map<string, VersionTag>()
    // What could not be looked at has not necessarily disappeared.
    for (const [path, tag] of known) {
      if (skipped.some(prefix => prefix === '' || path === prefix || path.startsWith(prefix.replace(/\/?$/, '/')))) files.set(path, tag)
    }
    for (const entry of entries) {
      if (entry.kind === 'file') files.set(entry.path, entry.versionTag)
    }
    return files
  }

  function deliver(result: StorageResult<StorageEvent>) {
    // Copy: a listener may unsubscribe while being called.
    // oxlint-disable-next-line unicorn/no-useless-spread
    for (const listener of [...listeners]) {
      if (!listeners.has(listener)) continue
      if (!result.ok) listeners.delete(listener)
      try {
        listener(result)
      } catch (error) {
        reportError(error)
      }
    }
  }

  async function compare() {
    if (!listeners.size) return
    const listed = await listing()
    if (!listed.ok) return deliver(listed)
    const before = known
    known = filesOf(listed.value)
    for (const [path, versionTag] of known) {
      const old = before.get(path)
      if (old !== versionTag) deliver({ ok: true, value: { type: old === undefined ? 'created' : 'changed', path, versionTag } })
    }
    for (const path of before.keys()) {
      if (!known.has(path)) deliver({ ok: true, value: { type: 'deleted', path } })
    }
  }

  /** Looks for changes now, and again after `pollInterval` while something watches. */
  function check(): Promise<unknown> {
    queue = queue.then(async () => {
      clearTimeout(timer)
      await compare()
      clearTimeout(timer)
      if (listeners.size) timer = setTimeout(check, pollInterval)
    }).catch(error => {
      // One failed check, such as a locked folder: try again later.
      reportError(error)
      if (listeners.size) timer = setTimeout(check, pollInterval)
    })
    return queue
  }

  /** Reports this provider's own change without waiting for the next check. */
  function changed<T>(result: StorageResult<T>) {
    if (result.ok && listeners.size) void check()
    return result
  }

  return {
    list: async () => {
      const listed = await listing()
      return listed.ok ? { ok: true, value: listed.value.entries } : listed
    },
    read: path => at(path, file => request('read', { path: file }, async response => ({
      bytes: new Uint8Array(await response.arrayBuffer()),
      versionTag: response.headers.get('x-wisch-tag') ?? '',
    }))),
    write: (path, bytes, expected) => at(path, async file => {
      if (bytes.byteLength > MAX_FILE) throw new Error(`${file} is larger than 64 MiB, the most \`wisch ui\` opens or saves.`)
      const params: Params = { path: file }
      if (expected === null) params.absent = ''
      else if (expected !== undefined) params.tag = expected
      return changed(await request('write', params, async response => (await response.json() as { tag: VersionTag }).tag, bytes.slice()))
    }),
    delete: (path, expected) => at(path, async file => {
      const params: Params = expected === undefined ? { path: file } : { path: file, tag: expected }
      return changed(await request('delete', params, nothing))
    }),
    mkdir: path => at(path, file => request('mkdir', { path: file }, nothing)),
    deleteDirectory: path => at(path, file => request('rmdir', { path: file }, nothing)),
    watch: async listener => {
      const listed = await listing()
      if (!listed.ok) return listed
      // The first watcher sets what later checks compare with.
      if (!listeners.size) known = filesOf(listed.value)
      // Wrapped so the same listener can subscribe twice.
      const subscription: StorageListener = event => listener(event)
      listeners.add(subscription)
      clearTimeout(timer)
      timer = setTimeout(check, pollInterval)
      return {
        ok: true,
        value: () => {
          listeners.delete(subscription)
          if (!listeners.size) clearTimeout(timer)
        },
      }
    },
  }
}
