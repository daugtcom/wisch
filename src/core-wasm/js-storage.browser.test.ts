/**
 * The storage contract through `JsStorage`: every call goes from JavaScript
 * into Rust, through filekit's `Storage` trait, to a JavaScript provider, and
 * its result and errors back the same way.
 */
import init, { StorageBridge as Bridge } from 'virtual:wisch-storage-contract-glue'
import wasmUrl from 'virtual:wisch-storage-contract-wasm'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { describeStorageProvider, type StorageFixture } from '../core/storage/contract'
import { MemoryWorkspace } from '../core/storage/memory'
import { normalizePath } from '../core/storage/provider'
import type {
  StorageEntry, StorageEvent, StorageListener, StorageProvider, StorageResult, VersionTag,
} from '../core/storage/provider'
import { openOpfsWorkspace } from '../storage/opfs'

/** The exports of `crates/wisch-core/src/wasm/storage_contract.rs`. */
interface StorageBridge {
  list(): Promise<StorageResult<StorageEntry[]>>
  read(path: string): Promise<StorageResult<{ bytes: Uint8Array; versionTag: VersionTag }>>
  write(path: string, bytes: Uint8Array, expected: VersionTag | null | undefined): Promise<StorageResult<VersionTag>>
  delete(path: string, expected: VersionTag | undefined): Promise<StorageResult<void>>
  mkdir(path: string): Promise<StorageResult<void>>
  deleteDirectory(path: string): Promise<StorageResult<void>>
  watch(): Promise<StorageResult<{ poll(): Promise<StorageResult<StorageEvent[]>>; free(): void }>>
  free(): void
}
const StorageBridge = Bridge as new (provider: StorageProvider) => StorageBridge

beforeAll(async () => {
  await init({ module_or_path: wasmUrl })
})

/** The provider as Rust sees it. Watching is filekit's polling of `list`. */
function throughRust(inner: StorageProvider): StorageProvider {
  const storage = new StorageBridge(inner)
  return {
    list: () => storage.list(),
    read: path => storage.read(path),
    write: (path, bytes, expected) => storage.write(path, bytes, expected),
    delete: (path, expected) => storage.delete(path, expected),
    mkdir: path => storage.mkdir(path),
    deleteDirectory: path => storage.deleteDirectory(path),
    async watch(listener: StorageListener) {
      const watched = await storage.watch()
      if (!watched.ok) return watched
      const subscription = new AbortController()
      void (async () => {
        while (!subscription.signal.aborted) {
          const polled = await watched.value.poll()
          if (subscription.signal.aborted) break
          if (!polled.ok) {
            listener(polled)
            break
          }
          for (const value of polled.value) listener({ ok: true, value })
          await new Promise(resolve => setTimeout(resolve, 20))
        }
        watched.value.free()
      })()
      return { ok: true, value: () => subscription.abort() }
    },
  }
}

describeStorageProvider('JsStorage over MemoryWorkspace', () => {
  const workspace = new MemoryWorkspace()
  return {
    provider: throughRust(workspace.open()),
    outside: workspace.outside,
    revokeAccess: () => workspace.revokeAccess(),
  }
}, { watchTimeout: 3000 })

function unwrap<T>(result: StorageResult<T>): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error))
  return result.value
}

/** The browser storage of the app, with real files and real exceptions. */
function opfsFixture(): StorageFixture {
  const name = `js-storage-${crypto.randomUUID()}`
  const outside = openOpfsWorkspace(name)
  return {
    provider: throughRust(openOpfsWorkspace(name)),
    // Another connection, as a second tab has.
    outside: {
      async write(path, bytes) {
        unwrap(await outside.write(path, bytes))
      },
      async remove(path) {
        const { value: key } = normalizePath(path) as { value: string }
        const entries = unwrap(await outside.list())
          .filter(entry => entry.path === key || entry.path.startsWith(`${key}/`))
        // Deepest first, so that directories are empty when their turn comes.
        // oxlint-disable-next-line unicorn/no-array-sort -- `toSorted` is newer than the app's ES2022
        for (const entry of entries.sort((a, b) => b.path.length - a.path.length)) {
          unwrap(entry.kind === 'file'
            ? await outside.delete(entry.path)
            : await outside.deleteDirectory!(entry.path))
        }
      },
    },
    async cleanup() {
      const root = await navigator.storage.getDirectory()
      const workspaces = await root.getDirectoryHandle('workspaces')
      await workspaces.removeEntry(name, { recursive: true }).catch(() => {})
    },
  }
}

describeStorageProvider('JsStorage over OPFS', opfsFixture, { watchTimeout: 5000 })

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

const bytes = (text: string) => new TextEncoder().encode(text)

describe('JsStorage', () => {
  it('creates and removes directories, and says why it cannot', async () => {
    const storage = new StorageBridge(new MemoryWorkspace().open())
    expect(await storage.mkdir('a/b')).toEqual({ ok: true, value: undefined })
    expect(await storage.deleteDirectory('a')).toEqual({
      ok: false, error: { code: 'conflict', path: 'a', actualVersionTag: null },
    })
    expect(await storage.deleteDirectory('a/b')).toEqual({ ok: true, value: undefined })
    expect(await storage.deleteDirectory('a/b')).toEqual({ ok: false, error: { code: 'not-found', path: 'a/b' } })
  })

  it('refuses directories on a provider without them', async () => {
    const { mkdir: _, deleteDirectory: __, ...plain } = new MemoryWorkspace().open()
    const storage = new StorageBridge(plain as StorageProvider)
    await expect(storage.mkdir('a')).rejects.toThrow('does not support mkdir')
    await expect(storage.deleteDirectory('a')).rejects.toThrow('does not support deleteDirectory')
  })

  it('turns thrown errors into storage errors or keeps their name and message', async () => {
    const provider = new MemoryWorkspace().open()
    const storage = new StorageBridge(provider)
    const read = vi.spyOn(provider, 'read')

    read.mockRejectedValueOnce(new DOMException('vanished', 'NotFoundError'))
    expect(await storage.read('doc.md')).toEqual({ ok: false, error: { code: 'not-found', path: 'doc.md' } })
    read.mockRejectedValueOnce(new DOMException('changing', 'NotReadableError'))
    await expect(storage.read('doc.md')).rejects.toThrow('NotReadableError: changing')
    read.mockImplementationOnce(() => { throw new Error('broken') })
    await expect(storage.read('doc.md')).rejects.toThrow('Error: broken')
  })

  it('does not invent values for malformed results', async () => {
    const provider = new MemoryWorkspace().open()
    const storage = new StorageBridge(provider)
    vi.spyOn(provider, 'read').mockResolvedValue({} as never)
    vi.spyOn(provider, 'write').mockResolvedValue({ ok: true } as never)
    vi.spyOn(provider, 'list').mockResolvedValue({ ok: true, value: [{ kind: 'file', path: 'a' }] } as never)

    await expect(storage.read('a')).rejects.toThrow('malformed result for read')
    await expect(storage.write('a', bytes('x'), undefined)).rejects.toThrow('malformed result for write')
    await expect(storage.list()).rejects.toThrow('malformed result for list')
  })

  it('runs overlapping calls, also from within the provider, and can be freed meanwhile', async () => {
    const provider = new MemoryWorkspace({ 'a.md': 'a', 'b.md': 'b' }).open()
    const storage = new StorageBridge(provider)
    const read = provider.read.bind(provider)
    const { promise: held, resolve: release } = deferred()
    let nested: Promise<unknown> | undefined
    vi.spyOn(provider, 'read').mockImplementation(async path => {
      if (path === 'a.md') {
        // Back into the module while it is still making this very call.
        nested = storage.read('b.md')
        await held
      }
      return read(path)
    })

    const first = storage.read('a.md')
    const others = Promise.all(Array.from({ length: 50 }, (_, i) => storage.write(`n${i}.md`, bytes('n'), null)))
    expect((await others).filter(result => !result.ok)).toEqual([])
    await expect(nested).resolves.toMatchObject({ ok: true, value: { bytes: bytes('b') } })

    // The first call is still running: freeing its handle must not break it.
    storage.free()
    release()
    await expect(first).resolves.toMatchObject({ ok: true, value: { bytes: bytes('a') } })
  })
})
