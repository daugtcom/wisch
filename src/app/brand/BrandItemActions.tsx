import { ContextMenu } from '@base-ui/react/context-menu'
import { Dialog } from '@base-ui/react/dialog'
import { Menu } from '@base-ui/react/menu'
import { createContext, useContext, useState, type ReactNode } from 'react'
import type { StorageProvider } from '../../core/storage'
import { useT } from '../preferences'
import {
  brandPath,
  deleteBrandItem,
  duplicateBrandItem,
  isBuiltinName,
  renameBrandItem,
  type BrandActionError,
  type BrandKind,
} from '../settings-actions'
import { sanitizeId } from './paths'

interface Target {
  kind: BrandKind
  id: string
}

interface BrandItemControls {
  rename: (target: Target) => void
  duplicate: (target: Target) => void
  remove: (target: Target) => void
  busy: boolean
}

const BrandItemContext = createContext<BrandItemControls>({
  rename: () => {},
  duplicate: () => {},
  remove: () => {},
  busy: false,
})

type Pending =
  | { mode: 'rename' | 'delete'; target: Target }
  | { mode: 'failed'; target: Target; message: string }

function DotsIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <circle cx="3" cy="8" r="1.25" /><circle cx="8" cy="8" r="1.25" /><circle cx="13" cy="8" r="1.25" />
    </svg>
  )
}

function useLabels() {
  const t = useT()
  return {
    actions: (kind: BrandKind) => ({
      profile: t('Profile actions', 'Profilaktionen'),
      theme: t('Theme actions', 'Designaktionen'),
      layout: t('Layout actions', 'Layoutaktionen'),
    })[kind],
    rename: (kind: BrandKind) => ({
      profile: t('Rename profile', 'Profil umbenennen'),
      theme: t('Rename theme', 'Design umbenennen'),
      layout: t('Rename layout', 'Layout umbenennen'),
    })[kind],
    remove: (kind: BrandKind) => ({
      profile: t('Delete profile?', 'Profil löschen?'),
      theme: t('Delete theme?', 'Design löschen?'),
      layout: t('Delete layout?', 'Layout löschen?'),
    })[kind],
  }
}

/** The `⋯` menu for a workspace profile, theme or layout. `button` shows it as a regular button, for the phone bar. */
export function BrandItemMenu({ kind, id, button = false }: { kind: BrandKind; id: string; button?: boolean }) {
  const t = useT()
  const labels = useLabels()
  const controls = useContext(BrandItemContext)
  const target = { kind, id }
  return (
    <Menu.Root>
      <Menu.Trigger
        className={button ? 'button brand-item-button' : 'document-menu'}
        data-variant={button ? 'quiet' : undefined}
        disabled={controls.busy}
        aria-label={`${labels.actions(kind)}: ${id}`}
        title={labels.actions(kind)}
      >
        <DotsIcon />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="positioner" align="end" sideOffset={4}>
          <Menu.Popup className="menu">
            <Menu.Item className="menu-item" onClick={() => controls.rename(target)}>{t('Rename', 'Umbenennen')}</Menu.Item>
            <Menu.Item className="menu-item" onClick={() => controls.duplicate(target)}>{t('Duplicate', 'Duplizieren')}</Menu.Item>
            <Menu.Item className="menu-item" data-action="delete" onClick={() => controls.remove(target)}>{t('Delete', 'Löschen')}</Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

/** Right-click menu around a workspace item row; holds the row link and its `⋯` menu. */
export function BrandItemContextMenu({ kind, id, children }: { kind: BrandKind; id: string; children: ReactNode }) {
  const t = useT()
  const controls = useContext(BrandItemContext)
  const target = { kind, id }
  return (
    <ContextMenu.Root disabled={controls.busy}>
      <ContextMenu.Trigger className="document-row">{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="positioner">
          <ContextMenu.Popup className="menu">
            <ContextMenu.Item className="menu-item" onClick={() => controls.rename(target)}>{t('Rename', 'Umbenennen')}</ContextMenu.Item>
            <ContextMenu.Item className="menu-item" onClick={() => controls.duplicate(target)}>{t('Duplicate', 'Duplizieren')}</ContextMenu.Item>
            <ContextMenu.Item className="menu-item" data-action="delete" onClick={() => controls.remove(target)}>{t('Delete', 'Löschen')}</ContextMenu.Item>
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}

/**
 * Rename, duplicate and delete for the Settings list. `beforeChange` lets the
 * open editor save a pending edit first; `onDone` refreshes and navigates.
 */
export function BrandItemActions({ provider, defaults, beforeChange, onDone, children }: {
  provider: StorageProvider
  /** Ids that `wisch.json` uses as workspace defaults. */
  defaults: Partial<Record<BrandKind, string | null | undefined>>
  beforeChange: (target: Target) => Promise<void>
  onDone: (change: { kind: BrandKind; from: string; to?: string; mode: 'rename' | 'duplicate' | 'delete' }) => Promise<void>
  children: ReactNode
}) {
  const t = useT()
  const labels = useLabels()
  const [pending, setPending] = useState<Pending>()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  function message(code: BrandActionError, kind: BrandKind): string {
    switch (code) {
      case 'invalid-name': return t('Enter an id with lowercase letters, numbers, hyphens or underscores.', 'Gib eine ID mit Kleinbuchstaben, Zahlen, Bindestrichen oder Unterstrichen ein.')
      case 'builtin-name': return kind === 'theme'
        ? t('That name belongs to a built-in theme. Choose a different name.', 'Dieser Name gehört zu einem mitgelieferten Design. Wähle einen anderen Namen.')
        : t('That name belongs to a built-in layout. Choose a different name.', 'Dieser Name gehört zu einem mitgelieferten Layout. Wähle einen anderen Namen.')
      case 'target-exists': return t('That name is already in use.', 'Dieser Name wird bereits verwendet.')
      case 'not-found': return t('It no longer exists in this workspace.', 'Es existiert nicht mehr in diesem Arbeitsbereich.')
      case 'no-free-id': return t('Could not find a free id for the copy.', 'Für die Kopie wurde keine freie ID gefunden.')
      case 'partial': return t('Some files could not be deleted. Check the workspace and try again.', 'Einige Dateien konnten nicht gelöscht werden. Prüfe den Arbeitsbereich und versuche es erneut.')
      case 'permission-lost': return t('Wisch lost access to this workspace.', 'Wisch hat keinen Zugriff mehr auf diesen Arbeitsbereich.')
      case 'conflict': return t('The file changed outside Wisch.', 'Die Datei wurde außerhalb von Wisch geändert.')
      default: return t('The workspace returned an error.', 'Im Arbeitsbereich ist ein Fehler aufgetreten.')
    }
  }

  async function duplicate(target: Target) {
    if (busy) return
    setBusy(true)
    try {
      await beforeChange(target)
      const result = await duplicateBrandItem(provider, target.kind, target.id)
      if (!result.ok) {
        setError(undefined)
        setPending({ mode: 'failed', target, message: message(result.error, target.kind) })
        return
      }
      await onDone({ kind: target.kind, from: target.id, to: result.id, mode: 'duplicate' })
    } finally {
      setBusy(false)
    }
  }

  const controls: BrandItemControls = {
    rename(target) {
      setName(target.id)
      setError(undefined)
      setPending({ mode: 'rename', target })
    },
    duplicate: target => void duplicate(target),
    remove(target) {
      setError(undefined)
      setPending({ mode: 'delete', target })
    },
    busy,
  }

  const nextId = sanitizeId(name)
  const nextPath = pending?.mode === 'rename' ? brandPath(pending.target.kind, nextId) : null

  async function confirm() {
    if (!pending || busy || pending.mode === 'failed') return
    const { target } = pending
    if (pending.mode === 'rename') {
      if (nextId === target.id) return setPending(undefined)
      if (!nextPath) return setError(message('invalid-name', target.kind))
      if (isBuiltinName(target.kind, nextId)) return setError(message('builtin-name', target.kind))
    }
    setBusy(true)
    setError(undefined)
    try {
      await beforeChange(target)
      const result = pending.mode === 'rename'
        ? await renameBrandItem(provider, target.kind, target.id, nextId)
        : await deleteBrandItem(provider, target.kind, target.id)
      if (!result.ok) {
        setError(message(result.error, target.kind))
        return
      }
      setPending(undefined)
      await onDone(pending.mode === 'rename'
        ? { kind: target.kind, from: target.id, to: result.id, mode: 'rename' }
        : { kind: target.kind, from: target.id, mode: 'delete' })
    } finally {
      setBusy(false)
    }
  }

  function close() {
    if (busy) return
    setPending(undefined)
    setError(undefined)
  }

  const target = pending?.target
  const isDefault = target ? defaults[target.kind] === target.id : false

  return (
    <BrandItemContext.Provider value={controls}>
      {children}
      <Dialog.Root open={Boolean(pending)} onOpenChange={next => { if (!next) close() }}>
        <Dialog.Portal>
          <Dialog.Backdrop className="dialog-backdrop" />
          <Dialog.Popup className="dialog dialog-narrow">
            {pending && target && <>
              <Dialog.Title className="dialog-title">
                {pending.mode === 'rename'
                  ? labels.rename(target.kind)
                  : pending.mode === 'delete'
                    ? labels.remove(target.kind)
                    : t('Could not duplicate', 'Duplizieren nicht möglich')}
              </Dialog.Title>
              <Dialog.Description className="dialog-text">
                {pending.mode === 'failed' && pending.message}
                {pending.mode === 'rename' && t('Documents and workspace defaults that use the old id are updated.', 'Dokumente und Standardwerte, die die alte ID verwenden, werden angepasst.')}
                {pending.mode === 'delete' && <>
                  <strong className="brand-dialog-id">{target.id}</strong>{' '}
                  {target.kind === 'theme'
                    ? t('The theme folder is deleted with its logo and fonts. This cannot be undone.', 'Der Designordner wird mit Logo und Schriften gelöscht. Dies kann nicht rückgängig gemacht werden.')
                    : t('The file is deleted. This cannot be undone.', 'Die Datei wird gelöscht. Dies kann nicht rückgängig gemacht werden.')}
                  {' '}{t('Documents that use it show a missing reference until you choose another.', 'Dokumente, die es verwenden, zeigen einen fehlenden Verweis, bis du etwas anderes wählst.')}
                  {isDefault && <>{' '}{t('It is also a workspace default, so new documents start with a missing reference until you change the defaults.', 'Es ist auch ein Standardwert, daher beginnen neue Dokumente mit einem fehlenden Verweis, bis du die Standardwerte änderst.')}</>}
                </>}
              </Dialog.Description>
              <form className="brand-dialog-form" onSubmit={event => { event.preventDefault(); void confirm() }}>
                {pending.mode === 'rename' && (
                  <div className="field">
                    <label className="field-label" htmlFor="brand-rename-id">{t('New id', 'Neue ID')}</label>
                    <input
                      id="brand-rename-id"
                      className="field-input"
                      required
                      autoComplete="off"
                      spellCheck={false}
                      value={name}
                      aria-describedby="brand-rename-path"
                      onFocus={event => event.target.select()}
                      onChange={event => { setName(event.target.value); setError(undefined) }}
                    />
                    <p className="field-help" id="brand-rename-path">{nextPath ?? '—'}</p>
                  </div>
                )}
                {error && <p className="field-error" role="alert">{error}</p>}
                <div className="dialog-actions">
                  {pending.mode === 'failed' ? (
                    <Dialog.Close className="button" data-variant="primary" type="button">{t('Close', 'Schließen')}</Dialog.Close>
                  ) : <>
                    <Dialog.Close className="button" type="button" disabled={busy}>{t('Cancel', 'Abbrechen')}</Dialog.Close>
                    <button
                      className="button"
                      data-variant="primary"
                      data-action={pending.mode === 'delete' ? 'delete' : undefined}
                      type="submit"
                      disabled={busy || (pending.mode === 'rename' && !name.trim())}
                    >
                      {pending.mode === 'rename' ? t('Rename', 'Umbenennen') : t('Delete', 'Löschen')}
                    </button>
                  </>}
                </div>
              </form>
            </>}
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </BrandItemContext.Provider>
  )
}
