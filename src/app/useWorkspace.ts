import { useCallback, useEffect, useState } from 'react'
import type { StorageProvider } from '../core/storage'
import { createWorkspaceIndex, type WorkspaceFile, type WorkspaceIndex } from '../core-wasm/workspace'
import { openWorkspace, type Opened } from './workspaces'

export type WorkspaceState =
  | { status: 'loading' }
  | { status: 'ready'; provider: StorageProvider; name: string; storageScope?: string; files: readonly WorkspaceFile[]; index: WorkspaceIndex }
  | { status: 'private'; provider: StorageProvider; name: string; storageScope?: never; files: readonly WorkspaceFile[]; index: WorkspaceIndex }
  | { status: 'needs-permission'; name: string; grant: () => void }
  | { status: 'missing' }
  | { status: 'error'; message: string }

type Opening = Opened | { status: 'loading' } | { status: 'error'; message: string }

/**
 * Opens workspace `id` without reading its files. Unlike `useWorkspace` it
 * does not wait for the core, so the start screen can use it at once.
 */
export function useOpenedWorkspace(id: string) {
  const [opened, setOpened] = useState<Opening>({ status: 'loading' })

  useEffect(() => {
    let cancelled = false
    setOpened({ status: 'loading' })
    openWorkspace(id).then(
      result => { if (!cancelled) setOpened(result) },
      error => { if (!cancelled) setOpened({ status: 'error', message: String(error) }) },
    )
    return () => { cancelled = true }
  }, [id])

  return [opened, setOpened] as const
}

/** Keeps the file list of `provider` current; undefined until it is read. */
export function useWorkspaceIndex(provider: StorageProvider | undefined) {
  const [snapshot, setSnapshot] = useState<
    | { provider: StorageProvider; index: WorkspaceIndex; files: readonly WorkspaceFile[] }
    | { provider: StorageProvider; error: string }
  >()

  useEffect(() => {
    if (!provider) return
    let cancelled = false
    let dispose: (() => void) | undefined
    createWorkspaceIndex(provider).then(index => {
      if (cancelled) return index.dispose()
      setSnapshot({ provider, index, files: index.files })
      const stop = index.onChange(next => setSnapshot({ provider, index: next, files: next.files }))
      dispose = () => { stop(); index.dispose() }
    }, error => { if (!cancelled) setSnapshot({ provider, error: String(error) }) })
    return () => { cancelled = true; dispose?.() }
  }, [provider])

  // Never hand out the index of the workspace shown before.
  return snapshot?.provider === provider ? snapshot : undefined
}

/** Opens workspace `id` and keeps its file list current. */
export function useWorkspace(id: string): WorkspaceState {
  const [opened, setOpened] = useOpenedWorkspace(id)
  const snapshot = useWorkspaceIndex(opened.status === 'ready' || opened.status === 'private' ? opened.provider : undefined)

  const grant = useCallback(() => {
    if (opened.status !== 'needs-permission') return
    opened.grant().then(setOpened, error => setOpened({ status: 'error', message: String(error) }))
  }, [opened, setOpened])

  if (opened.status === 'ready' || opened.status === 'private') {
    if (!snapshot) return { status: 'loading' }
    if ('error' in snapshot) return { status: 'error', message: snapshot.error }
    return { ...opened, index: snapshot.index, files: snapshot.files }
  }
  if (opened.status === 'needs-permission') return { status: 'needs-permission', name: opened.name, grant }
  return opened
}
