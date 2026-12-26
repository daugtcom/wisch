import type { StorageProvider } from '../core/storage'
import { openOpfsWorkspace, reopenFolderWorkspace } from '../storage'
import { MemoryWorkspace } from '../core/storage/memory'
import { LOCAL_UI, localToken } from '../storage/local-ui'

export const BROWSER_WORKSPACE = 'browser'
const OPFS_NAME = 'default'

/** The tab's in-memory fallback, shared by the start screen and the editor. */
let privateWorkspace: MemoryWorkspace | undefined

export type Opened =
  | { status: 'ready'; provider: StorageProvider; name: string }
  | { status: 'needs-permission'; name: string; grant: () => Promise<Opened> }
  | { status: 'missing' }
  | { status: 'private'; provider: StorageProvider; name: string }

/** In `wisch ui` there is one workspace, whatever the address names: the folder it serves. */
async function openLocalFolder(): Promise<Opened> {
  const { openHttpWorkspace } = await import('../storage/http')
  const provider = openHttpWorkspace({ token: localToken() })
  const listed = await provider.list()
  if (!listed.ok) throw new Error('Wisch cannot reach the folder. Run `wisch ui` again.')
  return { status: 'ready', provider, name: 'Local folder' }
}

export async function openWorkspace(id: string): Promise<Opened> {
  if (LOCAL_UI) return openLocalFolder()
  if (id === BROWSER_WORKSPACE) {
    try {
      const provider = openOpfsWorkspace(OPFS_NAME)
      // Providers report failures as results, not exceptions; surface them at open time.
      const listed = await provider.list()
      if (!listed.ok) throw new Error(listed.error.code)
      return { status: 'ready', provider, name: 'This browser' }
    } catch {
      // Private window or other context where the Origin Private File System
      // is unavailable: fall back to an in-memory workspace. Documents work,
      // but nothing is persisted when the tab closes.
      // One shared in-memory workspace per tab, so documents survive navigating between screens.
      privateWorkspace ??= new MemoryWorkspace()
      return { status: 'private', provider: privateWorkspace.open(), name: 'This browser' }
    }
  }
  const folder = await reopenFolderWorkspace(id)
  if (!folder) return { status: 'missing' }
  const ready: Opened = { status: 'ready', provider: folder.provider, name: folder.name }
  if (await folder.access() === 'granted') return ready
  return {
    status: 'needs-permission',
    name: folder.name,
    // Must run inside a click: browsers only prompt for permission after a user gesture.
    grant: async () => await folder.requestAccess() ? ready : openWorkspace(id),
  }
}
