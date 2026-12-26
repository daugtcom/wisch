import type { StorageProvider } from '../core/storage'
import { openHandleWorkspace } from './handles'
import type { OutsideChangeOptions } from './handles'
import { LOCAL_UI } from './local-ui'
import { rememberFolder, touchFolder } from './recent'
import type { RecentFolder } from './recent'

// The permission and picker parts of the File System Access API are not in TypeScript's DOM types.
declare global {
  interface FileSystemHandle {
    queryPermission(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<PermissionState>
    requestPermission(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<PermissionState>
  }
  interface Window {
    showDirectoryPicker?: (options?: { id?: string; mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>
  }
}

/** A folder on disk opened as a workspace. */
export interface FolderWorkspace {
  /** Bookmark ID for this handle's locator across picks, tabs and restarts. */
  id: string
  /** The folder's name on disk. */
  name: string
  /** Every operation returns `permission-lost` while access is not granted. */
  provider: StorageProvider
  /** Whether the folder can be used now: `prompt` after a restart or when Chrome withdrew access. */
  access(): Promise<PermissionState>
  /**
   * Asks the user for access again and resolves to whether it was granted.
   * Must be called from a user gesture, such as a click on "Reconnect".
   */
  requestAccess(): Promise<boolean>
}

const readwrite = { mode: 'readwrite' } as const

/** Whether this browser can open folders on disk: desktop Chrome and Edge. Elsewhere use the browser workspace. */
export function isFolderWorkspaceSupported() {
  // `wisch ui` serves one folder; another one is another `wisch ui`.
  return !LOCAL_UI && typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function'
}

/**
 * Lets the user pick a folder, remembers it among the recent workspaces and
 * opens it. Resolves to `null` if the user cancels the picker.
 */
export async function pickFolderWorkspace(options?: OutsideChangeOptions): Promise<FolderWorkspace | null> {
  if (!isFolderWorkspaceSupported()) throw new Error('This browser cannot open folders')
  let handle: FileSystemDirectoryHandle
  try {
    handle = await window.showDirectoryPicker!({ id: 'wisch-workspace', mode: 'readwrite' })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null
    throw error
  }
  return openFolderWorkspace(await rememberFolder(handle), options)
}

/**
 * Opens a recent folder workspace, or resolves to `null` if it is not
 * remembered. After a restart access is usually `prompt`: check `access()` and
 * offer `requestAccess()` behind a button.
 */
export async function reopenFolderWorkspace(id: string, options?: OutsideChangeOptions): Promise<FolderWorkspace | null> {
  const folder = await touchFolder(id)
  return folder ? openFolderWorkspace(folder, options) : null
}

/**
 * Opens `folder` without asking for access. Its bookmark is not a recovery
 * identity: `isSameEntry()` compares locators, and the API exposes neither a
 * directory file ID nor a creation time. `File.lastModified` is for file contents.
 * Tests pass an OPFS directory in place of a picked folder.
 */
export function openFolderWorkspace(
  { id, name, handle }: Pick<RecentFolder, 'id' | 'name' | 'handle'>,
  options: OutsideChangeOptions = {},
): FolderWorkspace {
  const root = async () => {
    // Chrome withdraws access after a restart or when the tab sat in the background.
    if (await handle.queryPermission(readwrite) !== 'granted') {
      throw new DOMException(`No access to the folder ${name}`, 'NotAllowedError')
    }
    return handle
  }
  return {
    id,
    name,
    provider: openHandleWorkspace({ root, key: folderWorkspaceKey(id), outsideChanges: options }),
    access: () => handle.queryPermission(readwrite),
    requestAccess: async () => await handle.requestPermission(readwrite) === 'granted',
  }
}

/** The Web Lock and BroadcastChannel name shared by every tab on the folder. */
export function folderWorkspaceKey(id: string) {
  return `wisch:folder:${id}`
}
