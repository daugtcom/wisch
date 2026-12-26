import type { StorageProvider } from '../core/storage'
import { openHandleWorkspace } from './handles'

const identityFile = '.wisch-workspace-id'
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
    if (identity && await readIdentity(handle).catch(() => undefined) !== identity) {
      throw new DOMException('The browser workspace has changed.', 'NotAllowedError')
    }
    return handle
  }
  return openHandleWorkspace({ root, key: opfsWorkspaceKey(name), metadata: identityFile })
}

async function readIdentity(root: FileSystemDirectoryHandle): Promise<string | undefined> {
  const handle = await root.getFileHandle(identityFile)
  const id = await (await handle.getFile()).text()
  return uuid.test(id) ? id : undefined
}

/**
 * OPFS is app-controlled: keep a random identity inside the workspace, outside
 * its document tree. A recreated root gets a fresh identity even if the
 * origin's localStorage survives. Unreadable metadata leaves recovery off.
 */
export async function opfsWorkspaceIdentity(name: string): Promise<string | undefined> {
  try {
    return await navigator.locks.request(opfsWorkspaceKey(name), async () => {
      const root = await opfsWorkspaceRoot(name)
      try {
        return await readIdentity(root)
      } catch (error) {
        if (!(error instanceof DOMException) || error.name !== 'NotFoundError') throw error
      }
      const id = crypto.randomUUID()
      const handle = await root.getFileHandle(identityFile, { create: true })
      try {
        const writer = await handle.createWritable()
        try {
          await writer.write(id)
          await writer.close()
        } catch (error) {
          await writer.abort().catch(() => {})
          throw error
        }
      } catch (error) {
        await root.removeEntry(identityFile).catch(() => {})
        throw error
      }
      return id
    })
  } catch {
    return undefined
  }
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
