import { ContextMenu } from '@base-ui/react/context-menu'
import { Dialog } from '@base-ui/react/dialog'
import { Menu } from '@base-ui/react/menu'
import { useNavigate } from '@tanstack/react-router'
import { createContext, useContext, useState, type ReactNode } from 'react'
import { renameDocumentHistory } from '../core-wasm/history'
import { listEntries } from '../core-wasm/history'
import { moveDocument } from '../core-wasm/move'
import { normalizePath, readText, type StorageProvider, type VersionTag } from '../storage'
import { saveAsTemplate } from '../core-wasm/templates'
import { createDocument, describe } from './documents'
import { PickerSelect } from './PickerSelect'
import { forgetDocument } from './recents'
import { useT } from './preferences'
import { WorkspaceStorage } from './workspace-storage'
import type { FlushResult } from './useDocument'

export const FlushDocument = createContext<(() => Promise<FlushResult>) | undefined>(undefined)
type Action = 'rename' | 'move' | 'duplicate' | 'template' | 'delete'
type FileKind = 'document' | 'template'
const documentActions: Action[] = ['rename', 'move', 'duplicate', 'template', 'delete']
const templateActions: Action[] = ['rename', 'move', 'duplicate', 'delete']
const RESERVED_FOLDERS = new Set(['profiles', 'themes', 'layouts', 'templates'])
const isTemplatePath = (path: string) => path.startsWith('templates/')
function actionLabel(action: Action, t: ReturnType<typeof useT>) {
  switch (action) {
    case 'rename': return t('Rename', 'Umbenennen')
    case 'move': return t('Move', 'Verschieben')
    case 'duplicate': return t('Duplicate', 'Duplizieren')
    case 'template': return t('Save as template', 'Als Vorlage speichern')
    case 'delete': return t('Delete', 'Löschen')
  }
}
const Actions = createContext<(path: string, action: Action, kind: FileKind) => void>(() => {})

export function DocumentMenu({ path, kind = 'document' }: { path: string; kind?: FileKind }) {
  const t = useT()
  const choose = useContext(Actions)
  const actions = kind === 'template' ? templateActions : documentActions
  return (
    <Menu.Root>
      <Menu.Trigger className="document-menu" aria-label={t(`Actions for ${path}`, `Aktionen für ${path}`)} title={kind === 'template' ? t('Template actions', 'Vorlagenaktionen') : t('Document actions', 'Dokumentaktionen')}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <circle cx="3" cy="8" r="1.25" /><circle cx="8" cy="8" r="1.25" /><circle cx="13" cy="8" r="1.25" />
        </svg>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="positioner" align="end" sideOffset={4}>
          <Menu.Popup className="menu">
            {actions.map(action => (
              <Menu.Item className="menu-item" key={action} data-action={action} onClick={() => choose(path, action, kind)}>
                {actionLabel(action, t)}
              </Menu.Item>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

export function DocumentContextMenu({ path, kind = 'document', children }: { path: string; kind?: FileKind; children: ReactNode }) {
  const t = useT()
  const choose = useContext(Actions)
  const actions = kind === 'template' ? templateActions : documentActions
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger className="document-row">{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="positioner">
          <ContextMenu.Popup className="menu">
            {actions.map(action => (
              <ContextMenu.Item className="menu-item" key={action} data-action={action} onClick={() => choose(path, action, kind)}>
                {actionLabel(action, t)}
              </ContextMenu.Item>
            ))}
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}

export function DocumentActions({ provider, workspace, current, folders = [], onOpen, onChanged, children }: {
  provider: StorageProvider
  workspace: string
  current?: string
  folders?: readonly string[]
  onOpen?: () => void
  /** Called after a rename, move or delete; `destination` is the new path, if any. */
  onChanged?: (change: { path: string; destination?: string }) => void | Promise<void>
  children: ReactNode
}) {
  const t = useT()
  const storageScope = useContext(WorkspaceStorage)
  const navigate = useNavigate()
  const flush = useContext(FlushDocument)
  const [pending, setPending] = useState<{ path: string; action: Action; tag?: VersionTag }>()
  const [name, setName] = useState('')
  const [moveTarget, setMoveTarget] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  async function open(doc?: string) {
    onOpen?.()
    await navigate({ to: '/edit', search: { ws: workspace, doc } })
  }

  async function choose(path: string, action: Action, kind: FileKind) {
    if (busy) return
    setBusy(true)
    setError(undefined)
    setName(path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, ''))
    const folder = path.slice(0, Math.max(0, path.lastIndexOf('/')))
    setMoveTarget(isTemplatePath(path) ? folder || 'templates' : folder)
    try {
      // Copy the latest keystrokes, and save the current editor before navigating away.
      const saved = await flush?.()
      if (saved && !saved.ok) throw new Error(saved.message)
      const source = await readText(provider, path)
      if (!source.ok) throw new Error(describe(source.error.code))
      if (action === 'duplicate') {
        const name = kind === 'template' ? `${path.replace(/\.md$/i, '')} copy` : `${path.replace(/\.md$/i, '')} copy.md`
        const copy = await createDocument(provider, source.value.text, name)
        await open(copy)
      } else {
        setPending({ path, action, tag: source.value.versionTag })
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
      setPending({ path, action })
    } finally {
      setBusy(false)
    }
  }

  async function confirm() {
    if (busy || !pending || pending.tag === undefined) return
    const { path, action, tag } = pending
    const templatePath = isTemplatePath(path)
    function rawName() { return name.trim().replace(/\.md$/i, '').trim() }
    setBusy(true)
    setError(undefined)
    try {
      const template = templatePath
      let relative = ''
      if (action !== 'delete' && action !== 'move') {
        const raw = rawName()
        const invalidName = !raw || /[\\:*?"<>|]/.test(raw) || raw.startsWith('/') || raw.endsWith('/')
        const normalized = invalidName ? undefined : normalizePath(`${raw}.md`)
        const segments = normalized?.ok ? normalized.value.split('/') : []
        if (!normalized?.ok || segments.length === 0 || segments.some(segment => !segment || segment.startsWith('.') || segment === 'node_modules')
          || (action === 'template' && segments.length !== 1)) {
          throw new Error(t('Enter a file name without special characters. Use folder/name to put it in a folder.', 'Gib einen Dateinamen ohne Sonderzeichen ein. Mit ordner/name verschiebst du die Datei in einen Ordner.'))
        }
        relative = normalized.value
      }
      const latest = await provider.read(path)
      if (!latest.ok || latest.value.versionTag !== tag) throw new Error(t('The document changed. Close this dialog and try again.', 'Das Dokument wurde geändert. Schließe diesen Dialog und versuche es erneut.'))
      let destination: string | undefined
      if (action === 'delete') {
        // Keep named/sent versions, but never attach them to a future document of the same name.
        const archive = `.wisch/deleted/${crypto.randomUUID()}/${path}`
        const deleted = await provider.delete(path, tag)
        if (!deleted.ok) throw new Error(describe(deleted.error.code))
        forgetDocument(storageScope, path)
        const moved = await renameDocumentHistory(provider, path, archive)
        if (!moved.ok) throw new Error(t(`${template ? 'Template' : 'Document'} deleted. Its history is still linked to this file name.`, `${template ? 'Vorlage' : 'Dokument'} gelöscht. Der Verlauf ist noch mit diesem Dateinamen verknüpft.`))
      } else if (action === 'rename' || action === 'move') {
        if (action === 'move') {
          const file = path.slice(path.lastIndexOf('/') + 1)
          const allowed = template
            ? moveTarget === 'templates' || moveTarget.startsWith('templates/')
            : moveTarget === '' || !RESERVED_FOLDERS.has(moveTarget.split('/')[0])
          if (!allowed || moveTarget.split('/').some(segment => segment.startsWith('.') || segment === 'node_modules')) {
            throw new Error(t('Choose a valid destination folder.', 'Wähle einen gültigen Zielordner.'))
          }
          destination = moveTarget ? `${moveTarget}/${file}` : file
        } else {
          destination = template ? `templates/${relative}` : `${path.slice(0, path.lastIndexOf('/') + 1)}${relative}`
        }
        if (destination === path) return setPending(undefined)
        const history = await listEntries(provider, destination)
        if (!history.ok || history.value.length) throw new Error(t('That name has existing versions. Choose another name.', 'Unter diesem Namen gibt es bereits Versionen. Wähle einen anderen Namen.'))
        if (template) {
          const written = await provider.write(destination, latest.value.bytes, null)
          if (!written.ok) throw new Error(written.error.code === 'conflict' ? t('That name is already in use.', 'Dieser Name wird bereits verwendet.') : describe(written.error.code))
          const deleted = await provider.delete(path, tag)
          if (!deleted.ok) {
            await provider.delete(destination, written.value)
            throw new Error(describe(deleted.error.code))
          }
          const moved = await renameDocumentHistory(provider, path, destination)
          if (!moved.ok) throw new Error(t('The template was renamed, but its history could not be moved.', 'Die Vorlage wurde umbenannt, aber ihr Verlauf konnte nicht mitverschoben werden.'))
        } else {
          const result = await moveDocument(provider, path, destination, { moveOwnMedia: false, expectedVersionTag: tag })
          if (!result.ok) throw new Error(result.error.code === 'target-exists' ? t('That name is already in use.', 'Dieser Name wird bereits verwendet.') : describe(result.error.code))
        }
      } else if (action === 'template') {
        const stem = relative.replace(/\.md$/i, '')
        const result = await saveAsTemplate(provider, path, stem)
        if (!result.ok) throw new Error(result.error.code === 'target-exists' ? t('That template already exists.', 'Diese Vorlage existiert bereits.') : describe(result.error.code))
        destination = `templates/${stem}.md`
      }
      if (action === 'rename' || action === 'move') forgetDocument(storageScope, path)
      setPending(undefined)
      if (action !== 'template') await onChanged?.({ path, destination })
      if (current === path || action === 'template') await open(destination)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  const pendingTemplate = pending ? isTemplatePath(pending.path) : false
  const moveFolders = pendingTemplate
    ? ['templates', ...folders.filter(folder => folder.startsWith('templates/'))]
    : ['', ...folders.filter(folder => !folder.startsWith('templates/') && !RESERVED_FOLDERS.has(folder.split('/')[0]))]
  const moveItems = [...new Set(moveFolders)].sort((a, b) => a === '' || a === 'templates' ? -1 : b === '' || b === 'templates' ? 1 : a.localeCompare(b)).map(folder => ({
    value: folder,
    label: folder === '' ? t('Workspace root', 'Arbeitsbereich') : folder === 'templates' ? t('Templates', 'Vorlagen') : folder.replace(/^templates\//, ''),
  }))

  return (
    <Actions.Provider value={choose}>
      {children}
      <Dialog.Root open={Boolean(pending)} onOpenChange={next => { if (!next && !busy) setPending(undefined) }}>
        <Dialog.Portal>
          <Dialog.Backdrop className="dialog-backdrop" />
          <Dialog.Popup className="dialog dialog-narrow">
            {pending && <>
              <Dialog.Title className="dialog-title">{pending.action === 'delete' ? (isTemplatePath(pending.path) ? t('Delete template?', 'Vorlage löschen?') : t('Delete document?', 'Dokument löschen?')) : actionLabel(pending.action, t)}</Dialog.Title>
              <Dialog.Description className="dialog-text">
                {pending.action === 'delete'
                  ? (isTemplatePath(pending.path)
                    ? t(`Remove the template “${pending.path}” from this workspace? This cannot be undone. Documents made from it are kept.`, `Die Vorlage „${pending.path}“ aus diesem Arbeitsbereich entfernen? Dies kann nicht rückgängig gemacht werden. Daraus erstellte Dokumente bleiben erhalten.`)
                    : t(`Remove “${pending.path}” from this workspace? This cannot be undone. Saved versions and linked files are kept.`, `„${pending.path}“ aus diesem Arbeitsbereich entfernen? Dies kann nicht rückgängig gemacht werden. Gespeicherte Versionen und verknüpfte Dateien bleiben erhalten.`))
                  : pending.path}
              </Dialog.Description>
              <form className="brand-dialog-form" onSubmit={event => { event.preventDefault(); void confirm() }}>
                {pending.tag !== undefined && pending.action === 'move' && (
                  <div className="field">
                    <span className="field-label">{t('Destination', 'Zielordner')}</span>
                    <PickerSelect id="move-destination" aria-label={t('Destination', 'Zielordner')} value={moveTarget} items={moveItems} onChange={value => { setMoveTarget(value); setError(undefined) }} />
                  </div>
                )}
                {pending.tag !== undefined && pending.action !== 'delete' && pending.action !== 'move' && (
                  <label className="field">
                    <span className="field-label">{pending.action === 'rename' && !isTemplatePath(pending.path) ? t('File name', 'Dateiname') : t('Template name', 'Vorlagenname')}</span>
                    <input className="field-input" required value={name} onFocus={event => event.target.select()}
                      onChange={event => { setName(event.target.value); setError(undefined) }} />
                  </label>
                )}
                {error && <p className="field-error" role="alert">{error}</p>}
                <div className="dialog-actions">
                  <Dialog.Close className="button" type="button" disabled={busy}>{t('Cancel', 'Abbrechen')}</Dialog.Close>
                  {pending.tag !== undefined && (
                    <button className="button" data-variant="primary" data-action={pending.action} type="submit" disabled={busy}>
                      {actionLabel(pending.action, t)}
                    </button>
                  )}
                </div>
              </form>
            </>}
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </Actions.Provider>
  )
}
