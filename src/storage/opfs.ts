import type { StorageProvider } from '../core/storage'
import { openHandleWorkspace } from './handles'

/**
 * The browser workspace `name`, stored as a plain file tree in the Origin
 * Private File System under `workspaces/<name>/`. Every tab that opens the
 * same name shares the files, the write lock and the watch events.
 */
export function openOpfsWorkspace(name: string): StorageProvider {
  if (!name || name === '.' || name === '..' || /[/\\\0]/.test(name)) {
    throw new Error(`Invalid workspace name: ${JSON.stringify(name)}`)
  }
  return openHandleWorkspace({ root: () => opfsWorkspaceRoot(name), key: opfsWorkspaceKey(name) })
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
