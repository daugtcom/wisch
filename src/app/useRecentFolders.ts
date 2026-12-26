import { useEffect, useState } from 'react'
import { listRecentFolders } from '../storage'
import { LOCAL_UI } from '../storage/local-ui'
import type { Recent } from './recents'

export function useRecentFolders() {
  const [folders, setFolders] = useState<Extract<Recent, { kind: 'folder' }>[]>([])
  useEffect(() => {
    if (LOCAL_UI) return
    let active = true
    async function refresh() {
      const recent = await listRecentFolders().catch(() => [])
      if (active) setFolders(recent.map(({ id, name, openedAt }) => ({
        kind: 'folder', workspace: id, workspaceName: name, openedAt,
      })))
    }
    void refresh()
    // Another tab may have picked a folder and evicted an older one.
    window.addEventListener('focus', refresh)
    return () => {
      active = false
      window.removeEventListener('focus', refresh)
    }
  }, [])
  return folders
}
