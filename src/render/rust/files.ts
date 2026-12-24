import type { StorageProvider, StorageResult, VersionTag } from '../../core/storage/provider'

/**
 * The workspace files the Rust engine can need for a document: settings,
 * profiles, themes, layouts and images. Other documents and history are
 * never read, so they are never copied into the engine.
 */
export function isEngineFile(path: string): boolean {
  if (path.startsWith('.')) return false
  return path === 'wisch.json'
    || /^(profiles|themes|layouts)\//.test(path)
    || /\.(png|jpe?g|gif|svg|webp)$/i.test(path)
}

type Cached = { versionTag: VersionTag; bytes: Uint8Array }

function valueOf<T>(result: StorageResult<T>): T {
  if (!result.ok) throw new Error(`The workspace could not be read (${result.error.code}).`)
  return result.value
}

/** Reads the engine's files, reusing the bytes of files that have not changed. */
export function createFileReader(provider: StorageProvider) {
  let cache = new Map<string, Cached>()

  async function read(path: string, versionTag: VersionTag): Promise<Cached> {
    const cached = cache.get(path)
    if (cached?.versionTag === versionTag) return cached
    const { bytes } = valueOf(await provider.read(path))
    return { versionTag, bytes }
  }

  return async function readFiles(): Promise<Map<string, Uint8Array>> {
    const next = new Map<string, Cached>()
    for (const entry of valueOf(await provider.list())) {
      if (entry.kind !== 'file' || !isEngineFile(entry.path)) continue
      next.set(entry.path, await read(entry.path, entry.versionTag))
    }
    cache = next
    return new Map([...next].map(([path, { bytes }]) => [path, bytes]))
  }
}
