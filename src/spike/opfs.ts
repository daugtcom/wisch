import { createCollection, localOnlyCollectionOptions } from '@tanstack/db'
import { put, type Entry, type Store } from './files'

export async function openTree(report: (error: unknown) => void): Promise<Store> {
  const root = await navigator.storage.getDirectory()
  const name = 'wisch-spike-tree'
  const tree = await root.getDirectoryHandle(name, { create: true })
  const files = createCollection(localOnlyCollectionOptions<Entry, string>({
    getKey: row => row.path,
  }))
  await files.preload()
  const channel = new BroadcastChannel(name)

  async function handle(path: string, create = false) {
    const parts = path.split('/')
    const leaf = parts.pop()!
    let dir = tree
    for (const part of parts) dir = await dir.getDirectoryHandle(part, { create })
    return dir.getFileHandle(leaf, { create })
  }

  async function index(path: string, file: FileSystemFileHandle) {
    const data = await file.getFile()
    const bytes = await data.arrayBuffer()
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    await put(files, {
      path, text: new TextDecoder().decode(bytes), updatedAt: data.lastModified,
      versionTag: Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join(''),
    })
  }

  async function scan(dir: FileSystemDirectoryHandle, prefix = '') {
    for await (const child of dir.values()) {
      const path = prefix + child.name
      if (child.kind === 'directory') await scan(child, path + '/')
      else await index(path, child)
    }
  }

  // Serialize scans and read-backs with writes. Peers receive paths, never content.
  channel.onmessage = ({ data: path }) => {
    navigator.locks.request(name, async () => index(path, await handle(path))).catch(report)
  }
  try {
    await navigator.locks.request(name, () => scan(tree))
  } catch (error) {
    channel.close()
    throw error
  }
  return {
    files,
    save: (path, text) => navigator.locks.request(name, async () => {
      const file = await handle(path, true)
      const writer = await file.createWritable()
      await writer.write(text)
      await writer.close()
      channel.postMessage(path)
      await index(path, file)
    }),
    close() {
      channel.close()
      void files.cleanup()
    },
  }
}
