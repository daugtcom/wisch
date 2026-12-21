import { useCallback, useEffect, useState } from 'react'
import type { StorageProvider } from '../core/storage'
import { createWorkspaceIndex, type WorkspaceFile, type WorkspaceIndex } from '../core/workspace'
import { openWorkspace, type Opened } from './workspaces'

export type WorkspaceState =
  | { status: 'loading' }
  | { status: 'ready'; provider: StorageProvider; name: string; files: readonly WorkspaceFile[]; index: WorkspaceIndex }
  | { status: 'private'; provider: StorageProvider; name: string; files: readonly WorkspaceFile[]; index: WorkspaceIndex }
  | { status: 'needs-permission'; name: string; grant: () => void }
  | { status: 'missing' }
  | { status: 'error'; message: string }

/** Opens workspace `id` and keeps its file list current. */
export function useWorkspace(id: string): WorkspaceState {
  const [opened, setOpened] = useState<Opened | { status: 'loading' } | { status: 'error'; message: string }>({ status: 'loading' })
  const [snapshot, setSnapshot] = useState<{ index: WorkspaceIndex; files: readonly WorkspaceFile[] }>()

  useEffect(() => {
    let cancelled = false
    setOpened({ status: 'loading' })
    setSnapshot(undefined)
    openWorkspace(id).then(
      result => { if (!cancelled) setOpened(result) },
      error => { if (!cancelled) setOpened({ status: 'error', message: String(error) }) },
    )
    return () => { cancelled = true }
  }, [id])

  const provider = opened.status === 'ready' || opened.status === 'private' ? opened.provider : undefined
  useEffect(() => {
    if (!provider) return
    let cancelled = false
    let dispose: (() => void) | undefined
    createWorkspaceIndex(provider).then(index => {
      if (cancelled) return index.dispose()
      setSnapshot({ index, files: index.files })
      const stop = index.onChange(next => setSnapshot({ index: next, files: next.files }))
      dispose = () => { stop(); index.dispose() }
    }, error => { if (!cancelled) setOpened({ status: 'error', message: String(error) }) })
    return () => { cancelled = true; dispose?.() }
  }, [provider])

  const grant = useCallback(() => {
    if (opened.status !== 'needs-permission') return
    opened.grant().then(setOpened, error => setOpened({ status: 'error', message: String(error) }))
  }, [opened])

  if (opened.status === 'ready' || opened.status === 'private') {
    return snapshot
      ? { status: opened.status, provider: opened.provider, name: opened.name, files: snapshot.files, index: snapshot.index }
      : { status: 'loading' }
  }
  if (opened.status === 'needs-permission') return { status: 'needs-permission', name: opened.name, grant }
  return opened
}
