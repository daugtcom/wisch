import { ContextMenu } from '@base-ui/react/context-menu'
import { Dialog } from '@base-ui/react/dialog'
import { Menu } from '@base-ui/react/menu'
import { useNavigate } from '@tanstack/react-router'
import { createContext, useContext, useState, type ReactNode } from 'react'
import { renameDocumentHistory } from '../core-wasm/history'
import { normalizePath, type StorageProvider } from '../storage'
import type { WorkspaceFile } from '../core-wasm/workspace'
import { describe } from './documents'
import { forgetDocument } from './recents'
import { useT } from './preferences'
import { WorkspaceStorage } from './workspace-storage'

const RESERVED_FOLDERS = new Set(['profiles', 'themes', 'layouts', 'templates'])

interface FolderControls {
  create: () => void
  rename: (path: string) => void
  remove: (path: string) => void
  manageable: (path: string) => boolean
}

const FolderContext = createContext<FolderControls>({
  create: () => {},
  rename: () => {},
  remove: () => {},
  manageable: () => false,
})

export function useFolderActions() {
  return useContext(FolderContext)
}

/** The menu on a folder row: rename or delete a user folder. */
export function FolderMenu({ path }: { path: string }) {
  const t = useT()
  const controls = useFolderActions()
  if (!controls.manageable(path)) return null
  return (
    <Menu.Root>
      <Menu.Trigger
        className="document-menu"
        aria-label={t(`Actions for folder ${path}`, `Aktionen für Ordner ${path}`)}
        title={t('Folder actions', 'Ordneraktionen')}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <circle cx="3" cy="8" r="1.25" /><circle cx="8" cy="8" r="1.25" /><circle cx="13" cy="8" r="1.25" />
        </svg>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="positioner" align="end" sideOffset={4}>
          <Menu.Popup className="menu">
            <Menu.Item className="menu-item" onClick={() => controls.rename(path)}>
              {t('Rename', 'Umbenennen')}
            </Menu.Item>
            <Menu.Item className="menu-item" data-action="delete" onClick={() => controls.remove(path)}>
              {t('Delete', 'Löschen')}
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

/** Right-click menu for a user folder row. */
export function FolderContextMenu({ path, children }: { path: string; children: ReactNode }) {
  const t = useT()
  const controls = useFolderActions()
  if (!controls.manageable(path)) return <>{children}</>
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger className="document-row folder-row">{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="positioner">
          <ContextMenu.Popup className="menu">
            <ContextMenu.Item className="menu-item" onClick={() => controls.rename(path)}>
              {t('Rename', 'Umbenennen')}
            </ContextMenu.Item>
            <ContextMenu.Item className="menu-item" data-action="delete" onClick={() => controls.remove(path)}>
              {t('Delete', 'Löschen')}
            </ContextMenu.Item>
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}

type Pending = { mode: 'new' } | { mode: 'rename' | 'delete'; path: string }

function parentOf(path: string) {
  const slash = path.lastIndexOf('/')
  return slash === -1 ? '' : path.slice(0, slash)
}

function basename(path: string) {
  return path.slice(path.lastIndexOf('/') + 1)
}

function foldersUnder(paths: readonly string[], files: readonly WorkspaceFile[]) {
  return [...new Set([
    ...paths,
    ...files.flatMap(file => {
      const segments = file.path.split('/')
      segments.pop()
      return segments.map((_, index) => segments.slice(0, index + 1).join('/'))
    }),
  ])]
}

export function FolderActions({ provider, workspace, current, files, directories, refresh, children }: {
  provider: StorageProvider
  workspace: string
  current?: string
  files: readonly WorkspaceFile[]
  directories: readonly string[]
  refresh: () => Promise<void>
  children: ReactNode
}) {
  const t = useT()
  const storageScope = useContext(WorkspaceStorage)
  const navigate = useNavigate()
  const [pending, setPending] = useState<Pending>()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const controls: FolderControls = {
    create() {
      setName('')
      setError(undefined)
      setPending({ mode: 'new' })
    },
    rename(path) {
      setName(basename(path))
      setError(undefined)
      setPending({ mode: 'rename', path })
    },
    remove(path) {
      setError(undefined)
      setPending({ mode: 'delete', path })
    },
    manageable(path) {
      return !RESERVED_FOLDERS.has(path.split('/')[0])
    },
  }

  function close() {
    if (busy) return
    setPending(undefined)
    setError(undefined)
  }

  async function removeEmptyDirectories(base: string) {
    if (!provider.deleteDirectory) return
    const all = foldersUnder(directories, files)
    const affected = all
      .filter(path => path === base || path.startsWith(`${base}/`))
      .sort((a, b) => b.split('/').length - a.split('/').length)
    for (const path of affected) await provider.deleteDirectory(path).catch(() => undefined)
  }

  async function confirm() {
    if (!pending || busy) return
    setBusy(true)
    setError(undefined)
    try {
      if (pending.mode === 'new') {
        const normalized = normalizePath(name.trim())
        const segments = normalized.ok ? normalized.value.split('/') : []
        if (!normalized.ok || segments.length === 0 || segments.some(segment => !segment || segment.startsWith('.') || segment === 'node_modules')
          || RESERVED_FOLDERS.has(segments[0])) {
          throw new Error(t('Enter a folder name without special characters.', 'Gib einen Ordnernamen ohne Sonderzeichen ein.'))
        }
        const path = normalized.value
        if (directories.includes(path) || files.some(file => file.path === path || file.path.startsWith(`${path}/`))) {
          throw new Error(t('That folder already exists.', 'Dieser Ordner existiert bereits.'))
        }
        if (!provider.mkdir) throw new Error(t('This workspace cannot create folders.', 'Dieser Arbeitsbereich kann keine Ordner erstellen.'))
        const result = await provider.mkdir(path)
        if (!result.ok) throw new Error(describe(result.error.code))
        await refresh()
      } else if (pending.mode === 'rename') {
        const oldPath = pending.path
        const nextName = name.trim()
        if (!nextName || nextName.includes('/') || nextName.startsWith('.') || nextName === 'node_modules' || /[\\:*?"<>|]/.test(nextName)) {
          throw new Error(t('Enter a folder name without slashes or special characters.', 'Gib einen Ordnernamen ohne Schrägstrich oder Sonderzeichen ein.'))
        }
        const parent = parentOf(oldPath)
        const destination = parent ? `${parent}/${nextName}` : nextName
        if (destination === oldPath) return setPending(undefined)
        if ((!parent && RESERVED_FOLDERS.has(nextName)) || directories.includes(destination)
          || files.some(file => file.path === destination || file.path.startsWith(`${destination}/`))) {
          throw new Error(t('That folder name is already in use.', 'Dieser Ordnername wird bereits verwendet.'))
        }
        const prefix = `${oldPath}/`
        const moving = files.filter(file => file.path.startsWith(prefix)).sort((a, b) => a.path.localeCompare(b.path))
        if (!provider.mkdir) throw new Error(t('This workspace cannot rename folders.', 'Dieser Arbeitsbereich kann Ordner nicht umbenennen.'))
        const made = await provider.mkdir(destination)
        if (!made.ok) throw new Error(describe(made.error.code))
        for (const file of moving) {
          const target = `${destination}/${file.path.slice(prefix.length)}`
          const source = await provider.read(file.path)
          if (!source.ok) throw new Error(describe(source.error.code))
          const written = await provider.write(target, source.value.bytes, null)
          if (!written.ok) throw new Error(written.error.code === 'conflict' ? t('A file with that name already exists.', 'Eine Datei mit diesem Namen existiert bereits.') : describe(written.error.code))
          const deleted = await provider.delete(file.path, source.value.versionTag)
          if (!deleted.ok) {
            await provider.delete(target, written.value)
            throw new Error(describe(deleted.error.code))
          }
          if (file.kind === 'document' || file.kind === 'template') {
            forgetDocument(storageScope, file.path)
            await renameDocumentHistory(provider, file.path, target)
          }
        }
        await removeEmptyDirectories(oldPath)
        await refresh()
        if (current?.startsWith(prefix)) {
          await navigate({ to: '/edit', search: { ws: workspace, doc: `${destination}/${current.slice(prefix.length)}` } })
        }
      } else {
        const folder = pending.path
        const prefix = `${folder}/`
        const doomed = files.filter(file => file.path.startsWith(prefix))
        const archived = `.wisch/deleted/${crypto.randomUUID()}`
        for (const file of doomed) {
          const source = await provider.read(file.path)
          if (!source.ok) {
            if (source.error.code === 'not-found') continue
            throw new Error(describe(source.error.code))
          }
          const deleted = await provider.delete(file.path, source.value.versionTag)
          if (!deleted.ok) throw new Error(describe(deleted.error.code))
          forgetDocument(storageScope, file.path)
          if (file.kind === 'document' || file.kind === 'template') {
            const moved = await renameDocumentHistory(provider, file.path, `${archived}/${file.path}`)
            if (!moved.ok) throw new Error(t('The folder was deleted, but some history could not be archived.', 'Der Ordner wurde gelöscht, aber ein Teil des Verlaufs konnte nicht archiviert werden.'))
          }
        }
        await removeEmptyDirectories(folder)
        await refresh()
        if (current?.startsWith(prefix)) await navigate({ to: '/edit', search: { ws: workspace } })
      }
      setPending(undefined)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
      await refresh().catch(() => {})
    } finally {
      setBusy(false)
    }
  }

  const isDelete = pending?.mode === 'delete'
  const title = pending?.mode === 'new'
    ? t('New folder', 'Neuer Ordner')
    : pending?.mode === 'rename'
      ? t('Rename folder', 'Ordner umbenennen')
      : t('Delete folder?', 'Ordner löschen?')

  return (
    <FolderContext.Provider value={controls}>
      {children}
      <Dialog.Root open={Boolean(pending)} onOpenChange={next => { if (!next) close() }}>
        <Dialog.Portal>
          <Dialog.Backdrop className="dialog-backdrop" />
          <Dialog.Popup className="dialog dialog-narrow">
            {pending && <>
              <Dialog.Title className="dialog-title">{title}</Dialog.Title>
              <Dialog.Description className="dialog-text">
                {pending.mode === 'delete'
                  ? t(`Delete “${pending.path}” and everything inside it? This cannot be undone. Saved versions are kept.`, `„${pending.path}“ und alles darin löschen? Dies kann nicht rückgängig gemacht werden. Gespeicherte Versionen bleiben erhalten.`)
                  : pending.mode === 'rename'
                    ? pending.path
                    : t('Create a folder to keep documents together. To move a document into it, rename the document to folder/name.', 'Erstelle einen Ordner, um Dokumente zusammenzuhalten. Um ein Dokument hineinzulegen, benenne es in ordner/name um.')}
              </Dialog.Description>
              <form className="brand-dialog-form" onSubmit={event => { event.preventDefault(); void confirm() }}>
                {!isDelete && (
                  <label className="field">
                    <span className="field-label">{t('Folder name', 'Ordnername')}</span>
                    <input
                      className="field-input"
                      required
                      value={name}
                      placeholder={pending.mode === 'new' ? 'Archive' : undefined}
                      onFocus={event => event.target.select()}
                      onChange={event => { setName(event.target.value); setError(undefined) }}
                    />
                  </label>
                )}
                {error && <p className="field-error" role="alert">{error}</p>}
                <div className="dialog-actions">
                  <Dialog.Close className="button" type="button" disabled={busy}>{t('Cancel', 'Abbrechen')}</Dialog.Close>
                  <button
                    className="button"
                    data-variant="primary"
                    data-action={isDelete ? 'delete' : undefined}
                    type="submit"
                    disabled={busy || (!isDelete && !name.trim())}
                  >
                    {pending.mode === 'new'
                      ? t('Create folder', 'Ordner erstellen')
                      : pending.mode === 'rename'
                        ? t('Rename', 'Umbenennen')
                        : t('Delete', 'Löschen')}
                  </button>
                </div>
              </form>
            </>}
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </FolderContext.Provider>
  )
}
