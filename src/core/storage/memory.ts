import type { OutsideWriter } from './contract'
import { normalizePath } from './provider'
import type {
  StorageEntry, StorageError, StorageEvent, StorageListener, StorageProvider, StorageResult,
  VersionTag,
} from './provider'

type Node = { kind: 'directory' } | { kind: 'file'; bytes: Uint8Array; versionTag: VersionTag }

const permissionLost = { ok: false, error: { code: 'permission-lost' } } as const

/**
 * An in-memory workspace. Each `open()` returns an independent provider
 * connection; `outside` simulates writers that bypass Wisch entirely.
 */
export class MemoryWorkspace {
  private readonly nodes = new Map<string, Node>()
  private readonly listeners = new Set<StorageListener>()
  private revision = 0
  private revoked = false

  readonly outside: OutsideWriter = {
    write: async (path, bytes) => { this.unwrap(this.put(path, bytes)) },
    remove: async path => {
      const key = this.unwrap(normalizePath(path))
      if (!this.nodes.has(key)) this.unwrap(notFound(key))
      for (const [child, node] of this.nodes) {
        if (child !== key && !child.startsWith(`${key}/`)) continue
        this.nodes.delete(child)
        if (node.kind === 'file') this.emit({ type: 'deleted', path: child })
      }
    },
  }

  constructor(files: Record<string, string | Uint8Array> = {}) {
    for (const [path, content] of Object.entries(files)) {
      this.unwrap(this.put(path, typeof content === 'string' ? new TextEncoder().encode(content) : content))
    }
  }

  open(): StorageProvider {
    return {
      list: async () => {
        if (this.revoked) return permissionLost
        const entries: StorageEntry[] = []
        for (const [path, node] of this.nodes) {
          entries.push(node.kind === 'file'
            ? { kind: 'file', path, size: node.bytes.length, versionTag: node.versionTag }
            : { kind: 'directory', path })
        }
        return { ok: true, value: entries }
      },
      read: async path => {
        if (this.revoked) return permissionLost
        const result = this.resolveFile(path)
        if (!result.ok) return result
        const file = this.file(result.value)
        if (!file) return notFound(result.value)
        return { ok: true, value: { bytes: file.bytes.slice(), versionTag: file.versionTag } }
      },
      write: async (path, bytes, expected) => this.revoked ? permissionLost : this.put(path, bytes, expected),
      mkdir: async path => {
        if (this.revoked) return permissionLost
        const result = normalizePath(path)
        if (!result.ok) return result
        const key = result.value
        if (this.nodes.get(key)?.kind === 'file' || parents(key).some(parent => this.file(parent))) {
          return { ok: false, error: { code: 'invalid-path', path: key } }
        }
        for (const parent of parents(key)) {
          if (!this.nodes.has(parent)) this.nodes.set(parent, { kind: 'directory' })
        }
        this.nodes.set(key, { kind: 'directory' })
        return { ok: true, value: undefined }
      },
      deleteDirectory: async path => {
        if (this.revoked) return permissionLost
        const result = normalizePath(path)
        if (!result.ok) return result
        const key = result.value
        const node = this.nodes.get(key)
        if (!node) return notFound(key)
        if (node.kind !== 'directory') return { ok: false, error: { code: 'invalid-path', path: key } }
        for (const child of this.nodes.keys()) {
          if (child.startsWith(`${key}/`)) return { ok: false, error: { code: 'conflict', path: key, actualVersionTag: null } }
        }
        this.nodes.delete(key)
        return { ok: true, value: undefined }
      },
      delete: async (path, expected) => {
        if (this.revoked) return permissionLost
        const result = this.resolveFile(path, expected)
        if (!result.ok) return result
        if (!this.file(result.value)) return notFound(result.value)
        this.nodes.delete(result.value)
        this.emit({ type: 'deleted', path: result.value })
        return { ok: true, value: undefined }
      },
      watch: async listener => {
        if (this.revoked) return permissionLost
        // Wrap so the same listener can subscribe twice and unsubscribe independently.
        const subscription: StorageListener = event => listener(event)
        this.listeners.add(subscription)
        return { ok: true, value: () => { this.listeners.delete(subscription) } }
      },
    }
  }

  /** Simulates the user or browser withdrawing access: every operation fails and watchers end. */
  revokeAccess() {
    this.revoked = true
    const listeners = [...this.listeners]
    this.listeners.clear()
    for (const listener of listeners) queueMicrotask(() => listener(permissionLost))
  }

  private put(path: string, bytes: Uint8Array, expected?: VersionTag | null): StorageResult<VersionTag> {
    const result = this.resolveFile(path, expected)
    if (!result.ok) return result
    const key = result.value
    const type = this.nodes.has(key) ? 'changed' : 'created'
    for (const parent of parents(key)) {
      if (!this.nodes.has(parent)) this.nodes.set(parent, { kind: 'directory' })
    }
    const versionTag = `m${++this.revision}`
    this.nodes.set(key, { kind: 'file', bytes: bytes.slice(), versionTag })
    this.emit({ type, path: key, versionTag })
    return { ok: true, value: versionTag }
  }

  private file(path: string) {
    const node = this.nodes.get(path)
    return node?.kind === 'file' ? node : undefined
  }

  /** Validates that `input` can name a file and that its current tag matches `expected`. */
  private resolveFile(input: string, expected?: VersionTag | null): StorageResult<string> {
    const result = normalizePath(input)
    if (!result.ok) return result
    const path = result.value
    if (this.nodes.get(path)?.kind === 'directory' || parents(path).some(parent => this.file(parent))) {
      return { ok: false, error: { code: 'invalid-path', path } }
    }
    const actualVersionTag = this.file(path)?.versionTag ?? null
    if (expected !== undefined && expected !== actualVersionTag) {
      return { ok: false, error: { code: 'conflict', path, actualVersionTag } }
    }
    return result
  }

  /** Delivers asynchronously, like real providers, so listeners never run inside an operation. */
  private emit(event: StorageEvent) {
    for (const listener of this.listeners) {
      queueMicrotask(() => {
        if (this.listeners.has(listener)) listener({ ok: true, value: { ...event } })
      })
    }
  }

  private unwrap<T>(result: StorageResult<T>): T {
    if (!result.ok) throw new Error(`MemoryWorkspace: ${describeError(result.error)}`)
    return result.value
  }
}

function notFound(path: string) {
  return { ok: false, error: { code: 'not-found', path } } as const
}

function describeError(error: StorageError) {
  return 'path' in error ? `${error.code} ${error.path}` : error.code
}

function parents(path: string): string[] {
  const paths: string[] = []
  for (let i = path.indexOf('/'); i !== -1; i = path.indexOf('/', i + 1)) {
    paths.push(path.slice(0, i))
  }
  return paths
}
