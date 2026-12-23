import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openWorkspace } from '../app/workspaces'
import { readText, writeText } from '../core/storage'
import type { StorageEvent, StorageProvider, StorageResult } from '../core/storage'
import { describeStorageProvider } from '../core/storage/contract'
import type { OutsideWriter } from '../core/storage/contract'
import { isFolderWorkspaceSupported, openFolderWorkspace, pickFolderWorkspace, reopenFolderWorkspace } from './folder'
import type { OutsideChangeOptions } from './handles'
import { forgetFolder, listRecentFolders, recentFolder, rememberFolder } from './recent'

function unwrap<T>(result: StorageResult<T>): T {
  if (!result.ok) throw new Error(`Unexpected storage error: ${JSON.stringify(result.error)}`)
  return result.value
}

const event = (value: StorageEvent) => ({ ok: true, value })
const lost = { ok: false, error: { code: 'permission-lost' } } as const
const encode = (text: string) => new TextEncoder().encode(text)

/** An OPFS directory standing in for a folder the user picked: the native picker cannot be automated. */
async function freshFolder() {
  const name = `folder-${crypto.randomUUID()}`
  const folders = await (await navigator.storage.getDirectory()).getDirectoryHandle('folder-tests', { create: true })
  const handle = await folders.getDirectoryHandle(name, { create: true })
  const cleanup = () => folders.removeEntry(name, { recursive: true }).catch(() => {})
  return { name, handle, cleanup }
}

/** Takes access away the way Chrome does, by answering `prompt`, until the returned function restores it. */
function withdrawAccess(handle: FileSystemDirectoryHandle) {
  handle.queryPermission = async () => 'prompt'
  return () => {
    delete (handle as Partial<FileSystemDirectoryHandle>).queryPermission
  }
}

/** Changes the folder straight through its handle, like an editor or Git, and tells no one. */
function outsideWriter(root: FileSystemDirectoryHandle): OutsideWriter {
  async function parentOf(path: string, create = false) {
    const parts = path.split('/')
    const leaf = parts.pop()!
    let directory = root
    for (const part of parts) directory = await directory.getDirectoryHandle(part, { create })
    return { directory, leaf }
  }

  return {
    async write(path, bytes) {
      const { directory, leaf } = await parentOf(path, true)
      const writable = await (await directory.getFileHandle(leaf, { create: true })).createWritable()
      await writable.write(bytes.slice())
      await writable.close()
    },
    async remove(path) {
      const { directory, leaf } = await parentOf(path)
      await directory.removeEntry(leaf, { recursive: true })
    },
  }
}

async function folderFixture(options: OutsideChangeOptions) {
  const { name, handle, cleanup } = await freshFolder()
  const { provider } = openFolderWorkspace({ id: crypto.randomUUID(), name, handle }, options)
  return {
    provider,
    outside: outsideWriter(handle),
    revokeAccess() {
      withdrawAccess(handle)
      // Coming back to the tab checks the folder again.
      dispatchEvent(new Event('focus'))
    },
    cleanup,
  }
}

/** Collects watch results until the returned stop is called. */
async function watching(workspace: { provider: StorageProvider }) {
  const results: StorageResult<StorageEvent>[] = []
  const stop = unwrap(await workspace.provider.watch(result => results.push(result)))
  return { results, stop }
}

async function clearRecentFolders() {
  for (const { id } of await listRecentFolders()) await forgetFolder(id)
}

const never = 60 * 60 * 1000

// Folder workspaces need the permission API, which only Chromium has.
describe.runIf('queryPermission' in FileSystemHandle.prototype)('Folder workspace', () => {
  describeStorageProvider('Folder with polling', () => folderFixture({ observer: false, fileInterval: 50, treeInterval: 200 }), { watchTimeout: 3000 })

  describe.runIf('FileSystemObserver' in globalThis)('with FileSystemObserver', () => {
    describeStorageProvider('Folder', () => folderFixture({ fileInterval: never, treeInterval: never }), { watchTimeout: 3000 })
  })

  const folders: Awaited<ReturnType<typeof freshFolder>>[] = []
  async function folder() {
    const created = await freshFolder()
    folders.push(created)
    return created
  }
  afterEach(async () => {
    vi.restoreAllMocks()
    for (const { cleanup } of folders.splice(0)) await cleanup()
  })

  it('polls recently read files for outside changes', async () => {
    const { name, handle } = await folder()
    const workspace = openFolderWorkspace({ id: crypto.randomUUID(), name, handle }, { observer: false, fileInterval: 50, treeInterval: never })
    const outside = outsideWriter(handle)
    await outside.write('bids/response.md', encode('one'))
    unwrap(await readText(workspace.provider, 'bids/response.md'))
    const { results, stop } = await watching(workspace)

    await outside.write('bids/response.md', encode('two'))
    await vi.waitFor(async () => {
      const { versionTag } = unwrap(await workspace.provider.read('bids/response.md'))
      expect(results).toContainEqual(event({ type: 'changed', path: 'bids/response.md', versionTag }))
    })
    await outside.remove('bids/response.md')
    await vi.waitFor(() => expect(results.at(-1)).toEqual(event({ type: 'deleted', path: 'bids/response.md' })))
    stop()
  })

  it('polls the whole tree for outside changes', async () => {
    const { name, handle } = await folder()
    const workspace = openFolderWorkspace({ id: crypto.randomUUID(), name, handle }, { observer: false, fileInterval: never, treeInterval: 50 })
    const outside = outsideWriter(handle)
    await outside.write('untouched.md', encode('same'))
    const { results, stop } = await watching(workspace)

    await outside.write('templates/nda.md', encode('NDA'))
    await vi.waitFor(async () => {
      const { versionTag } = unwrap(await workspace.provider.read('templates/nda.md'))
      expect(results).toEqual([event({ type: 'created', path: 'templates/nda.md', versionTag })])
    })
    stop()
  })

  it('checks again when the window gets focus', async () => {
    const { name, handle } = await folder()
    const workspace = openFolderWorkspace({ id: crypto.randomUUID(), name, handle }, { observer: false, fileInterval: never, treeInterval: never })
    const { results, stop } = await watching(workspace)
    await outsideWriter(handle).write('doc.md', encode('one'))
    dispatchEvent(new Event('focus'))
    await vi.waitFor(() => expect(results).toHaveLength(1))
    expect(results[0]).toEqual(event({ type: 'created', path: 'doc.md', versionTag: unwrap(await workspace.provider.read('doc.md')).versionTag }))
    stop()
  })

  it('does not overwrite an outside change that lands while a write is staged', async () => {
    const { name, handle } = await folder()
    const { provider } = openFolderWorkspace({ id: crypto.randomUUID(), name, handle })
    const mine = unwrap(await writeText(provider, 'doc.md', 'mine'))

    const createWritable = FileSystemFileHandle.prototype.createWritable
    let staged = 0
    vi.spyOn(FileSystemFileHandle.prototype, 'createWritable').mockImplementation(async function (this: FileSystemFileHandle, ...args) {
      const writable = await createWritable.apply(this, args)
      if (staged++) return writable
      const write = writable.write.bind(writable)
      writable.write = async data => {
        await write(data)
        await outsideWriter(handle).write('doc.md', encode('theirs'))
      }
      return writable
    })

    const result = await writeText(provider, 'doc.md', 'overwrite', mine)
    const theirs = unwrap(await readText(provider, 'doc.md'))
    expect(theirs.text).toBe('theirs')
    expect(result).toEqual({ ok: false, error: { code: 'conflict', path: 'doc.md', actualVersionTag: theirs.versionTag } })
  })

  it('returns permission-lost while access is withdrawn and works again once it is granted', async () => {
    const { name, handle } = await folder()
    const workspace = openFolderWorkspace({ id: crypto.randomUUID(), name, handle }, { observer: false })
    unwrap(await writeText(workspace.provider, 'doc.md', 'one'))
    const { results } = await watching(workspace)

    const restore = withdrawAccess(handle)
    expect(await workspace.access()).toBe('prompt')
    expect(await workspace.provider.read('doc.md')).toEqual(lost)
    dispatchEvent(new Event('focus'))
    await vi.waitFor(() => expect(results).toEqual([lost]))

    restore()
    expect(await workspace.requestAccess()).toBe(true)
    expect(unwrap(await readText(workspace.provider, 'doc.md')).text).toBe('one')
  })

  describe('recent workspaces', () => {
    beforeEach(clearRecentFolders)
    afterAll(clearRecentFolders)

    it('remembers picked folders, newest first, and keeps the id of a folder picked again', async () => {
      const [a, b] = [await folder(), await folder()]
      const first = await rememberFolder(a.handle)
      const second = await rememberFolder(b.handle)
      expect(second.id).not.toBe(first.id)
      expect((await listRecentFolders()).map(({ id }) => id)).toEqual([second.id, first.id])

      const again = await rememberFolder(a.handle)
      expect(again).toMatchObject({ id: first.id, name: a.name })
      expect(again.openedAt).toBeGreaterThanOrEqual(second.openedAt)
      const recent = await listRecentFolders()
      expect(recent.map(({ id }) => id)).toEqual([first.id, second.id])
      expect(await recent[0].handle.isSameEntry(a.handle)).toBe(true)

      await forgetFolder(first.id)
      expect((await listRecentFolders()).map(({ id }) => id)).toEqual([second.id])
    })

    it('assigns one workspace id to concurrent picks of the same folder', async () => {
      const { handle } = await folder()
      const [first, second] = await Promise.all([rememberFolder(handle), rememberFolder(handle)])
      expect(second.id).toBe(first.id)
      const recent = await listRecentFolders()
      expect(recent.map(({ id }) => id)).toEqual([first.id])
      expect(await recent[0].handle.isSameEntry(handle)).toBe(true)
    })

    it('forgets the least recently opened beyond ten folders', async () => {
      const remembered = []
      for (let i = 0; i < 11; i++) remembered.push(await rememberFolder((await folder()).handle))
      const recent = await listRecentFolders()
      expect(recent).toHaveLength(10)
      expect(recent.map(({ id }) => id)).not.toContain(remembered[0].id)
    })

    it('reopens a remembered folder with its files', async () => {
      const { handle } = await folder()
      const { id } = await rememberFolder(handle)
      await outsideWriter(handle).write('doc.md', encode('kept'))

      const workspace = (await reopenFolderWorkspace(id))!
      expect(workspace).toMatchObject({ id, name: handle.name })
      expect(await workspace.access()).toBe('granted')
      expect(unwrap(await readText(workspace.provider, 'doc.md')).text).toBe('kept')
      expect(await reopenFolderWorkspace(crypto.randomUUID())).toBeNull()
      expect((await recentFolder(id))!.openedAt).toBeGreaterThan(0)
    })

    it('opens a remembered folder in the app until it is forgotten', async () => {
      const { name, handle } = await folder()
      const { id } = await rememberFolder(handle)
      await outsideWriter(handle).write('doc.md', encode('kept'))

      const opened = await openWorkspace(id)
      expect(opened).toMatchObject({ status: 'ready', name })
      if (opened.status !== 'ready') throw new Error('Expected a ready workspace')
      expect(unwrap(await readText(opened.provider, 'doc.md')).text).toBe('kept')

      await forgetFolder(id)
      expect(await openWorkspace(id)).toEqual({ status: 'missing' })
    })

    it('lets the app reconnect a folder after access is withdrawn', async () => {
      const { name, handle } = await folder()
      const { id } = await rememberFolder(handle)
      // IndexedDB returns a fresh handle, so intercept its permission check on the prototype.
      vi.spyOn(FileSystemHandle.prototype, 'queryPermission').mockResolvedValue('prompt')
      vi.spyOn(FileSystemHandle.prototype, 'requestPermission').mockResolvedValueOnce('denied').mockResolvedValueOnce('granted')
      const opened = await openWorkspace(id)
      expect(opened).toMatchObject({ status: 'needs-permission', name })
      if (opened.status !== 'needs-permission') throw new Error('Expected a permission prompt')
      const retry = await opened.grant()
      expect(retry).toMatchObject({ status: 'needs-permission', name })
      if (retry.status !== 'needs-permission') throw new Error('Expected another permission prompt')
      expect(await retry.grant()).toMatchObject({ status: 'ready', name })
    })

    it('opens and remembers the picked folder, and nothing if the picker is cancelled', async () => {
      const { handle } = await folder()
      vi.stubGlobal('showDirectoryPicker', vi.fn().mockResolvedValueOnce(handle).mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError')))
      expect(isFolderWorkspaceSupported()).toBe(true)

      const workspace = (await pickFolderWorkspace())!
      expect(window.showDirectoryPicker).toHaveBeenCalledWith({ id: 'wisch-workspace', mode: 'readwrite' })
      expect((await listRecentFolders()).map(({ id }) => id)).toEqual([workspace.id])
      unwrap(await writeText(workspace.provider, 'doc.md', 'picked'))
      expect(await pickFolderWorkspace()).toBeNull()
      vi.unstubAllGlobals()
    })
  })
})
