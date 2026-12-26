import type { StorageProvider } from '../core/storage'
import { openHandleWorkspace } from './handles'

const metadataDirectory = '.wisch'
const identityFile = 'opfs-workspace-id'
const identityHeader = 'wisch-opfs-workspace-v1\n'
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

/**
 * The browser workspace `name`, stored as a plain file tree in the Origin
 * Private File System under `workspaces/<name>/`. Every tab that opens the
 * same name shares the files, the write lock and the watch events.
 */
export function openOpfsWorkspace(name: string, identity?: string): StorageProvider {
  if (!name || name === '.' || name === '..' || /[/\\\0]/.test(name)) {
    throw new Error(`Invalid workspace name: ${JSON.stringify(name)}`)
  }
  const root = async () => {
    const handle = await opfsWorkspaceRoot(name)
    if (identity) {
      const current = await handle.getDirectoryHandle(metadataDirectory).then(readIdentity).catch(() => undefined)
      if (current !== identity) throw new DOMException('The browser workspace has changed.', 'NotAllowedError')
    }
    return handle
  }
  return openHandleWorkspace({
    root,
    key: opfsWorkspaceKey(name),
    metadata: identity ? `${metadataDirectory}/${identityFile}` : undefined,
  })
}

async function readIdentity(directory: FileSystemDirectoryHandle): Promise<string | undefined> {
  const handle = await directory.getFileHandle(identityFile)
  const contents = await (await handle.getFile()).text()
  const id = contents.slice(identityHeader.length)
  return contents.startsWith(identityHeader) && uuid.test(id) ? id : undefined
}

/**
 * OPFS is app-controlled: keep a random identity inside the workspace, outside
 * its document tree, under Wisch's reserved `.wisch/` directory. A recreated
 * root gets a fresh identity even if the origin's localStorage survives.
 * Unrecognized metadata leaves persistence off and the file accessible.
 */
export async function opfsWorkspaceIdentity(name: string): Promise<string | undefined> {
  try {
    return await navigator.locks.request(opfsWorkspaceKey(name), () =>
      // Catch inside the lock: Firefox reports a rejected lock callback as an
      // uncaught error, and missing storage (a private window) is expected.
      readOrCreateIdentity(name).catch(() => undefined),
    )
  } catch {
    return undefined
  }
}

async function readOrCreateIdentity(name: string): Promise<string | undefined> {
  const root = await opfsWorkspaceRoot(name)
  const directory = await root.getDirectoryHandle(metadataDirectory, { create: true })
  try {
    return await readIdentity(directory)
  } catch (error) {
    if (!(error instanceof DOMException) || error.name !== 'NotFoundError') throw error
  }
  const id = crypto.randomUUID()
  const handle = await directory.getFileHandle(identityFile, { create: true })
  try {
    const writer = await handle.createWritable()
    try {
      await writer.write(identityHeader + id)
      await writer.close()
    } catch (error) {
      await writer.abort().catch(() => {})
      throw error
    }
  } catch (error) {
    await directory.removeEntry(identityFile).catch(() => {})
    throw error
  }
  return id
}

/** The workspace's directory, created on first use. */
export async function opfsWorkspaceRoot(name: string) {
  const workspaces = await (await navigator.storage.getDirectory()).getDirectoryHandle('workspaces', { create: true })
  return workspaces.getDirectoryHandle(name, { create: true })
}

/** The Web Lock and BroadcastChannel name shared by every tab on the workspace. */
export function opfsWorkspaceKey(name: string) {
  return `wisch:${name}`
}
