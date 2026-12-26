import { afterEach, describe, expect, it, vi } from 'vitest'
import { commands } from 'vitest/browser'
import { readText, writeText } from '../core/storage'
import type { StorageEvent, StorageResult } from '../core/storage'
import { describeStorageProvider } from '../core/storage/contract'
import type { OutsideWriter } from '../core/storage/contract'
import type { ChangeNotice } from './handles'
import { openOpfsWorkspace, opfsWorkspaceIdentity, opfsWorkspaceKey, opfsWorkspaceRoot } from './opfs'
import { openWorkspace } from '../app/workspaces'
import { BROWSER_WORKSPACE } from '../app/workspaces'

function unwrap<T>(result: StorageResult<T>): T {
  if (!result.ok) throw new Error(`Unexpected storage error: ${JSON.stringify(result.error)}`)
  return result.value
}

const event = (value: StorageEvent) => ({ ok: true, value })

/** A fresh workspace name and a cleanup that removes its directory. */
function freshWorkspace() {
  const name = `test-${crypto.randomUUID()}`
  const cleanup = async () => {
    const workspaces = await (await navigator.storage.getDirectory()).getDirectoryHandle('workspaces')
    await workspaces.removeEntry(name, { recursive: true }).catch(() => {})
  }
  return { name, cleanup }
}

/** Writes straight to OPFS and announces the change, like another tab would. */
function outsideWriter(name: string): OutsideWriter {
  function announce(notices: ChangeNotice[]) {
    const channel = new BroadcastChannel(opfsWorkspaceKey(name))
    channel.postMessage(notices)
    channel.close()
  }

  async function parentOf(path: string, create = false) {
    const parts = path.split('/')
    const leaf = parts.pop()!
    let directory = await opfsWorkspaceRoot(name)
    for (const part of parts) directory = await directory.getDirectoryHandle(part, { create })
    return { directory, leaf }
  }

  return {
    async write(path, bytes) {
      const { directory, leaf } = await parentOf(path, true)
      const existed = await directory.getFileHandle(leaf).then(() => true, () => false)
      const writable = await (await directory.getFileHandle(leaf, { create: true })).createWritable()
      await writable.write(bytes.slice())
      await writable.close()
      announce([{ type: existed ? 'changed' : 'created', path }])
    },
    async remove(path) {
      const { directory, leaf } = await parentOf(path)
      const files: string[] = []
      async function collect(handle: FileSystemHandle, path: string) {
        if (handle.kind === 'file') return files.push(path)
        for await (const child of (handle as FileSystemDirectoryHandle).values()) await collect(child, `${path}/${child.name}`)
      }
      const handle = await directory.getDirectoryHandle(leaf).catch(() => directory.getFileHandle(leaf))
      await collect(handle, path)
      await directory.removeEntry(leaf, { recursive: true })
      announce(files.map(path => ({ type: 'deleted', path })))
    },
  }
}

describeStorageProvider('OPFS', () => {
  const { name, cleanup } = freshWorkspace()
  return { provider: openOpfsWorkspace(name), outside: outsideWriter(name), cleanup }
})

describe('OPFS workspace', () => {
  afterEach(() => commands.closePeer())

  it('stores the workspace as plain files under workspaces/<name>', async () => {
    const { name, cleanup } = freshWorkspace()
    const provider = openOpfsWorkspace(name)
    unwrap(await provider.write('bids/logo.png', Uint8Array.of(0, 255, 137)))

    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('workspaces')
    const file = await (await (await root.getDirectoryHandle(name)).getDirectoryHandle('bids')).getFileHandle('logo.png')
    expect(new Uint8Array(await (await file.getFile()).arrayBuffer())).toEqual(Uint8Array.of(0, 255, 137))
    await cleanup()
  })

  it('creates one private identity for concurrent opens and fails closed on corrupt metadata', async () => {
    const { name, cleanup } = freshWorkspace()
    try {
      const [first, second] = await Promise.all([opfsWorkspaceIdentity(name), opfsWorkspaceIdentity(name)])
      expect(first).toBeTruthy()
      expect(second).toBe(first)
      const provider = openOpfsWorkspace(name, first)
      expect(unwrap(await provider.list())).toEqual([{ kind: 'directory', path: '.wisch' }])
      const path = '.wisch/opfs-workspace-id'
      for (const result of await Promise.all([
        provider.read(path),
        writeText(provider, path, 'replacement'),
        provider.delete(path),
        provider.mkdir!(`${path}/nested`),
      ])) {
        expect(result).toMatchObject({ ok: false, error: { code: 'invalid-path' } })
      }

      const root = await opfsWorkspaceRoot(name)
      const metadata = await root.getDirectoryHandle('.wisch')
      const writer = await (await metadata.getFileHandle('opfs-workspace-id')).createWritable()
      await writer.write('Unrecognized metadata')
      await writer.close()
      expect(await opfsWorkspaceIdentity(name)).toBeUndefined()
      expect(await provider.list()).toEqual({ ok: false, error: { code: 'permission-lost' } })
      const unscoped = openOpfsWorkspace(name)
      expect(unwrap(await unscoped.list())).toContainEqual(expect.objectContaining({ path, kind: 'file' }))
      expect(unwrap(await readText(unscoped, path)).text).toBe('Unrecognized metadata')
    } finally {
      await cleanup()
    }
  })

  it('leaves a pre-existing root file at the old marker path accessible even if it looks like a UUID', async () => {
    const { name, cleanup } = freshWorkspace()
    const path = '.wisch-workspace-id'
    const source = crypto.randomUUID()
    try {
      unwrap(await writeText(openOpfsWorkspace(name), path, source))
      const identity = await opfsWorkspaceIdentity(name)
      expect(identity).toBeTruthy()
      expect(identity).not.toBe(source)
      const provider = openOpfsWorkspace(name, identity)
      expect(unwrap(await provider.list())).toContainEqual(expect.objectContaining({ path, kind: 'file' }))
      expect(unwrap(await readText(provider, path)).text).toBe(source)
    } finally {
      await cleanup()
    }
  })

  it.each(['AbortError', 'NotReadableError'])('reads a file again that changed during the read (%s)', async error => {
    const { name, cleanup } = freshWorkspace()
    const provider = openOpfsWorkspace(name)
    const versionTag = unwrap(await writeText(provider, 'doc.md', 'text'))
    // Firefox rejects with AbortError when another tab writes the file meanwhile.
    const read = vi.spyOn(Blob.prototype, 'arrayBuffer')
    const fail = () => read.mockRejectedValueOnce(new DOMException('The operation was aborted.', error))

    fail()
    expect(unwrap(await provider.list())).toEqual([{ kind: 'file', path: 'doc.md', size: 4, versionTag }])
    fail()
    expect(await readText(provider, 'doc.md')).toEqual({ ok: true, value: { text: 'text', versionTag } })
    read.mockRestore()
    await cleanup()
  })

  it('rejects invalid workspace names', () => {
    for (const name of ['', '.', '..', 'a/b', 'a\\b']) expect(() => openOpfsWorkspace(name)).toThrow('Invalid workspace name')
  })

  it('keeps files and tags across a reload', async () => {
    const { name, cleanup } = freshWorkspace()
    await commands.openPeer(name)
    const versionTag = unwrap(await commands.callPeer('write', 'bids/response.md', 'Grüße'))
    await commands.reloadPeer()
    expect(await commands.callPeer('read', 'bids/response.md')).toEqual({ ok: true, value: { text: 'Grüße', versionTag } })
    expect(await readText(openOpfsWorkspace(name), 'bids/response.md')).toEqual({ ok: true, value: { text: 'Grüße', versionTag } })
    await cleanup()
  })

  it('shows two pages each other\'s writes and deletes', async () => {
    const { name, cleanup } = freshWorkspace()
    const provider = openOpfsWorkspace(name)
    const results: StorageResult<StorageEvent>[] = []
    const stop = unwrap(await provider.watch(result => results.push(result)))
    await commands.openPeer(name)
    const peerResults = () => commands.callPeer('events')

    const theirs = unwrap(await commands.callPeer('write', 'doc.md', 'theirs', null))
    await vi.waitFor(() => expect(results).toContainEqual(event({ type: 'created', path: 'doc.md', versionTag: theirs })))

    const mine = unwrap(await writeText(provider, 'doc.md', 'mine', theirs))
    await vi.waitFor(async () => expect(await peerResults()).toContainEqual(event({ type: 'changed', path: 'doc.md', versionTag: mine })))
    expect(await commands.callPeer('write', 'doc.md', 'stale', theirs)).toEqual({
      ok: false, error: { code: 'conflict', path: 'doc.md', actualVersionTag: mine },
    })

    unwrap(await provider.delete('doc.md', mine))
    await vi.waitFor(async () => expect(await peerResults()).toContainEqual(event({ type: 'deleted', path: 'doc.md' })))

    const again = unwrap(await commands.callPeer('write', 'doc.md', 'mine', null))
    expect(again).not.toBe(mine)
    unwrap(await commands.callPeer('delete', 'doc.md', again))
    await vi.waitFor(() => expect(results.at(-1)).toEqual(event({ type: 'deleted', path: 'doc.md' })))
    stop()
    await cleanup()
  })

  it('lets exactly one of many concurrent creates win', async () => {
    const { name, cleanup } = freshWorkspace()
    const [a, b] = [openOpfsWorkspace(name), openOpfsWorkspace(name)]
    const writes = Array.from({ length: 10 }, (_, i) => writeText(i % 2 ? a : b, 'doc.md', `writer ${i}`, null))
    const results = await Promise.all(writes)
    expect(results.filter(result => result.ok)).toHaveLength(1)
    await cleanup()
  })

  it('falls back to in-memory workspace when storage is unavailable', async () => {
    // Mock navigator.storage.getDirectory to reject with a PersistenceUnavailable error
    const mockGetDirectory = vi.spyOn(navigator.storage, 'getDirectory').mockImplementation(() => {
      const err = new Error('PersistenceUnavailable')
      // @ts-ignore
      err.name = 'PersistenceUnavailable'
      return Promise.reject(err)
    })

    // Act: try to open the browser workspace
    const result = await openWorkspace(BROWSER_WORKSPACE)
    // Assert: status should be 'private' indicating the fallback path
    expect(result.status).toBe('private')
    expect(result).not.toHaveProperty('storageScope')
    // Clean up the mock
    mockGetDirectory.mockRestore()
  })
})
