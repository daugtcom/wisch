import { Dialog } from '@base-ui/react/dialog'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { recordEntry, type HistoryEntry, type HistoryEntryKind } from '../core-wasm/history'
import { listEntries, compareEntries, isVersionEntry, nextVersionName, changelogMarkdown, restoreEntry, restoreField, restoreTextChanges, type CompareResult } from '../core-wasm/history'
import type { StorageProvider } from '../storage'
import {
  buildDiffView,
  formatHistoryTime,
  historyEntryDetail,
  toggleTextSelection,
  type DiffView,
} from './history-model'
import {
  AgentEditIcon,
  CreatedIcon,
  ExportIcon,
  HistoryIcon,
  IdleIcon,
  NamedIcon,
  SentIcon,
} from './icons'
import type { FlushResult } from './useDocument'
import { useT } from './preferences'

type CompareTo = HistoryEntry | 'current'

type CompareState =
  | { status: 'loading'; from: HistoryEntry; to: CompareTo }
  | { status: 'ready'; from: HistoryEntry; to: CompareTo; result: CompareResult; view: DiffView }
  | { status: 'error'; from: HistoryEntry; to: CompareTo; message: string }

interface ConfirmState {
  entryId: string
  label: string
}

function kindIcon(kind: HistoryEntryKind): ReactNode {
  switch (kind) {
    case 'created': return <CreatedIcon />
    case 'agent-edit': return <AgentEditIcon />
    case 'export': return <ExportIcon />
    case 'idle': return <IdleIcon />
    case 'named': return <NamedIcon />
    case 'sent': return <SentIcon />
  }
}

type Translate = ReturnType<typeof useT>

function restoreErrorMessage(error: { code?: string } | undefined, t: Translate): string {
  switch (error?.code) {
    case 'stale':
    case 'conflict': return t('The file changed outside Wisch. Try again.', 'Die Datei wurde außerhalb von Wisch geändert. Versuche es erneut.')
    case 'permission-lost': return t('Wisch lost access to this folder.', 'Wisch hat keinen Zugriff mehr auf diesen Ordner.')
    case 'not-found': return t('That version is no longer available.', 'Diese Version ist nicht mehr verfügbar.')
    case 'invalid-path': return t('The file path is not valid.', 'Der Dateipfad ist ungültig.')
    default: return t('The version could not be restored.', 'Die Version konnte nicht wiederhergestellt werden.')
  }
}

function entryLabel(entry: Pick<HistoryEntry, 'kind' | 'name' | 'note'>, t: Translate): string {
  const own = entry.name?.trim() || entry.note?.trim()
  if (own) return own
  switch (entry.kind) {
    case 'created': return t('Created', 'Erstellt')
    case 'agent-edit': return t('Agent edit', 'Agent-Änderung')
    case 'export': return t('Export', 'Export')
    case 'idle': return t('Idle save', 'Automatisch gespeichert')
    case 'named': return t('Named', 'Benannt')
    case 'sent': return t('Sent', 'Gesendet')
  }
}

function entryTime(iso: string, t: Translate): string {
  const label = formatHistoryTime(iso)
  if (label.startsWith('Today ')) return `${t('Today', 'Heute')} ${label.slice(6)}`
  if (label.startsWith('Yesterday ')) return `${t('Yesterday', 'Gestern')} ${label.slice(10)}`
  return label
}

function compareTitle(from: HistoryEntry, to: CompareTo, t: Translate): string {
  const fromLabel = entryLabel(from, t)
  if (to === 'current') return `${fromLabel} → ${t('Current', 'Aktuell')}`
  return `${fromLabel} → ${entryLabel(to, t)}`
}

export interface HistoryPanelProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  provider: StorageProvider
  path: string
  /** Saves pending edits so a version or compare uses the exact editor text. */
  flush: () => Promise<FlushResult>
  /** Bumped when history changed outside the panel (for example a PDF export). */
  revision?: number
}

/**
 * History side sheet: newest-first entries with a "Save version" prompt
 * (prefilled with the next simple name and an optional note), a "Since last
 * version" shortcut, a generated changelog, compare-with-current and
 * two-version compare, and whole, field or text-change restores.
 */
export function HistoryPanel({ open, onOpenChange, provider, path, flush, revision = 0 }: HistoryPanelProps) {
  const t = useT()
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null)
  const [listError, setListError] = useState<string>()
  const [latestVersion, setLatestVersion] = useState<HistoryEntry | null>(null)
  const [compare, setCompare] = useState<CompareState | null>(null)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [selectedText, setSelectedText] = useState<number[]>([])
  const [confirm, setConfirm] = useState<ConfirmState | null>(null)
  const [saveOpen, setSaveOpen] = useState(false)
  const [versionName, setVersionName] = useState('')
  const [versionNote, setVersionNote] = useState('')
  const [changelog, setChangelog] = useState<string>()
  const [saveError, setSaveError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string>()
  const [notice, setNotice] = useState<string>()
  const compareSeq = useRef(0)
  const nameRef = useRef<HTMLInputElement>(null)

  const refresh = useCallback(async () => {
    try {
      const listed = await listEntries(provider, path)
      if (listed.ok) {
        setEntries(listed.value)
        setLatestVersion(listed.value.find(isVersionEntry) ?? null)
        setListError(undefined)
      } else {
        setEntries([])
        setLatestVersion(null)
        setListError(listed.error.code === 'permission-lost'
          ? t('Wisch lost access to this folder.', 'Wisch hat keinen Zugriff mehr auf diesen Ordner.')
          : t('History could not be loaded.', 'Der Verlauf konnte nicht geladen werden.'))
      }
    } catch {
      setEntries([])
      setLatestVersion(null)
      setListError(t('History could not be loaded.', 'Der Verlauf konnte nicht geladen werden.'))
    }
  }, [provider, path, t])

  // Each opening starts at the list with fresh entries and a fresh version lookup.
  useEffect(() => {
    if (!open) return
    compareSeq.current += 1
    setEntries(null)
    setListError(undefined)
    setCompare(null)
    setSelectedIds([])
    setSelectedText([])
    setConfirm(null)
    setSaveOpen(false)
    setVersionName('')
    setVersionNote('')
    setChangelog(undefined)
    setSaveError(undefined)
    setBusy(false)
    setActionError(undefined)
    setNotice(undefined)
    void refresh()
  }, [open, refresh])

  useEffect(() => {
    if (saveOpen) nameRef.current?.focus()
  }, [saveOpen])

  // Keep an open panel current when an action outside it records a history entry.
  useEffect(() => {
    if (!open || revision === 0) return
    void refresh()
  }, [revision, open, refresh])

  const entryById = (id: string) => entries?.find(entry => entry.id === id)

  const recompute = async (from: HistoryEntry, source: string) => {
    const seq = ++compareSeq.current
    try {
      const result = await compareEntries(provider, path, from.id, 'current', source)
      if (seq !== compareSeq.current) return
      const view = buildDiffView(result)
      setCompare({ status: 'ready', from, to: 'current', result, view })
      setSelectedText(view.changedIndexes)
    } catch (error) {
      if (seq !== compareSeq.current) return
      setCompare({
        status: 'error',
        from,
        to: 'current',
        message: error instanceof Error ? error.message : t('The versions could not be compared.', 'Die Versionen konnten nicht verglichen werden.'),
      })
    }
  }

  const startCompare = async (fromId: string, toId: string | 'current') => {
    const from = entryById(fromId)
    if (!from) return
    let to: CompareTo
    if (toId === 'current') {
      to = 'current'
    } else {
      const target = entryById(toId)
      if (!target) return
      to = target
    }
    const seq = ++compareSeq.current
    setCompare({ status: 'loading', from, to })
    setConfirm(null)
    setActionError(undefined)
    setNotice(undefined)
    setSelectedIds([])
    try {
      let currentSource: string | undefined
      if (to === 'current') {
        const flushed = await flush()
        if (!flushed.ok) {
          if (seq === compareSeq.current) setCompare({ status: 'error', from, to, message: flushed.message })
          return
        }
        currentSource = flushed.source
      }
      const result = await compareEntries(provider, path, from.id, to === 'current' ? 'current' : to.id, currentSource)
      if (seq !== compareSeq.current) return
      const view = buildDiffView(result)
      setCompare({ status: 'ready', from, to, result, view })
      setSelectedText(view.changedIndexes)
    } catch (error) {
      if (seq !== compareSeq.current) return
      setCompare({
        status: 'error',
        from,
        to,
        message: error instanceof Error ? error.message : t('The versions could not be compared.', 'Die Versionen konnten nicht verglichen werden.'),
      })
    }
  }

  const sinceLastVersion = () => {
    if (!latestVersion) return
    void startCompare(latestVersion.id, 'current')
  }

  const showChangelog = async () => {
    if (!entries) return
    setBusy(true)
    setActionError(undefined)
    setChangelog(undefined)
    try {
      setChangelog(await changelogMarkdown(provider, path, entries))
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t('The changelog could not be generated.', 'Der Changelog konnte nicht erzeugt werden.'))
    } finally {
      setBusy(false)
    }
  }

  const copyChangelog = async () => {
    if (!changelog) return
    try {
      await navigator.clipboard.writeText(changelog)
      setNotice(t('Changelog copied.', 'Changelog kopiert.'))
    } catch {
      setActionError(t('The changelog could not be copied.', 'Der Changelog konnte nicht kopiert werden.'))
    }
  }

  const compareSelected = () => {
    if (!entries) return
    // Entries are newest first, so the later match is the older "before" side.
    const chosen = entries.filter(entry => selectedIds.includes(entry.id))
    if (chosen.length !== 2) return
    void startCompare(chosen[1].id, chosen[0].id)
  }

  const toggleSelected = (id: string) => {
    setSelectedIds(previous => {
      if (previous.includes(id)) return previous.filter(candidate => candidate !== id)
      if (previous.length >= 2) return previous
      return [...previous, id]
    })
  }

  const backToList = () => {
    compareSeq.current += 1
    setCompare(null)
    setConfirm(null)
    setActionError(undefined)
    setSelectedText([])
  }

  const saveVersion = async () => {
    const name = versionName.trim()
    if (!name) {
      setSaveError(t('Give the version a name.', 'Gib der Version einen Namen.'))
      return
    }
    const note = versionNote.trim()
    setBusy(true)
    setSaveError(undefined)
    try {
      const flushed = await flush()
      if (!flushed.ok) {
        setSaveError(flushed.message)
        return
      }
      const recorded = await recordEntry(provider, path, flushed.source, {
        kind: 'named',
        name,
        ...(note ? { note } : {}),
        now: new Date(),
      })
      if (!recorded.ok) {
        setSaveError(recorded.error.code === 'permission-lost'
          ? t('Wisch lost access to this folder.', 'Wisch hat keinen Zugriff mehr auf diesen Ordner.')
          : t('The version could not be saved.', 'Die Version konnte nicht gespeichert werden.'))
        return
      }
      if (!recorded.value) {
        setSaveError(t('The version could not be saved.', 'Die Version konnte nicht gespeichert werden.'))
        return
      }
      setVersionName('')
      setVersionNote('')
      setSaveOpen(false)
      setChangelog(undefined)
      await refresh()
      setNotice(t(`Saved version “${name}”.`, `Version „${name}“ gespeichert.`))
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : t('The version could not be saved.', 'Die Version konnte nicht gespeichert werden.'))
    } finally {
      setBusy(false)
    }
  }

  /** Saves pending edits and reads the file's version tag for a conflict-safe restore. */
  const prepareRestore = async (): Promise<{ ok: true; source: string; tag: string } | { ok: false; message: string }> => {
    const flushed = await flush()
    if (!flushed.ok) return { ok: false, message: flushed.message }
    const read = await provider.read(path)
    if (!read.ok) {
      return {
        ok: false,
        message: read.error.code === 'permission-lost'
          ? t('Wisch lost access to this folder.', 'Wisch hat keinen Zugriff mehr auf diesen Ordner.')
          : t('The document could not be read.', 'Das Dokument konnte nicht gelesen werden.'),
      }
    }
    return { ok: true, source: flushed.source, tag: read.value.versionTag }
  }

  const restoreWhole = async (entryId: string, label: string) => {
    setBusy(true)
    setActionError(undefined)
    try {
      const prepared = await prepareRestore()
      if (!prepared.ok) {
        setActionError(prepared.message)
        return
      }
      const result = await restoreEntry(provider, path, entryId, { currentVersionTag: prepared.tag })
      if (!result.ok) {
        setActionError(restoreErrorMessage(result.error, t))
        return
      }
      await refresh()
      setConfirm(null)
      compareSeq.current += 1
      setCompare(null)
      setSelectedIds([])
      setSelectedText([])
      setNotice(t(`Restored “${label}”. A new entry was added to history.`, `„${label}“ wiederhergestellt. Im Verlauf wurde ein neuer Eintrag angelegt.`))
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t('The version could not be restored.', 'Die Version konnte nicht wiederhergestellt werden.'))
    } finally {
      setBusy(false)
    }
  }

  const restoreOneField = async (fieldPath: string) => {
    if (!compare || compare.status !== 'ready' || compare.to !== 'current') return
    const from = compare.from
    setBusy(true)
    setActionError(undefined)
    setNotice(undefined)
    try {
      const prepared = await prepareRestore()
      if (!prepared.ok) {
        setActionError(prepared.message)
        return
      }
      const result = await restoreField(provider, path, from.id, fieldPath, { currentVersionTag: prepared.tag })
      if (!result.ok) {
        setActionError(restoreErrorMessage(result.error, t))
        return
      }
      await refresh()
      setNotice(t(`Restored field ${fieldPath} from ${entryLabel(from, t)}.`, `Feld ${fieldPath} aus ${entryLabel(from, t)} wiederhergestellt.`))
      await recompute(from, result.value.source as string)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t('The field could not be restored.', 'Das Feld konnte nicht wiederhergestellt werden.'))
    } finally {
      setBusy(false)
    }
  }

  const restoreSelectedText = async () => {
    if (!compare || compare.status !== 'ready' || compare.to !== 'current') return
    if (selectedText.length === 0) return
    const from = compare.from
    const indexes = [...selectedText].sort((a, b) => a - b)
    setBusy(true)
    setActionError(undefined)
    setNotice(undefined)
    try {
      const prepared = await prepareRestore()
      if (!prepared.ok) {
        setActionError(prepared.message)
        return
      }
      const result = await restoreTextChanges(provider, path, from.id, indexes, { currentVersionTag: prepared.tag })
      if (!result.ok) {
        setActionError(restoreErrorMessage(result.error, t))
        return
      }
      await refresh()
      setNotice(indexes.length === 1
        ? t(`Restored 1 text change from ${entryLabel(from, t)}.`, `1 Textänderung aus ${entryLabel(from, t)} wiederhergestellt.`)
        : t(`Restored ${indexes.length} text changes from ${entryLabel(from, t)}.`, `${indexes.length} Textänderungen aus ${entryLabel(from, t)} wiederhergestellt.`))
      await recompute(from, result.value.source as string)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t('The text changes could not be restored.', 'Die Textänderungen konnten nicht wiederhergestellt werden.'))
    } finally {
      setBusy(false)
    }
  }

  const renderList = () => (
    <>
      {saveOpen ? (
        <form
          className="history-save"
          onSubmit={event => {
            event.preventDefault()
            void saveVersion()
          }}
        >
          <label className="dialog-label" htmlFor="history-version-name">{t('Version name', 'Versionsname')}</label>
          <input
            id="history-version-name"
            className="dialog-input"
            type="text"
            autoComplete="off"
            ref={nameRef}
            placeholder={t('v2', 'v2')}
            value={versionName}
            disabled={busy}
            onChange={event => {
              setVersionName(event.target.value)
              setSaveError(undefined)
            }}
          />
          <label className="dialog-label" htmlFor="history-version-note">{t('Note (optional)', 'Notiz (optional)')}</label>
          <input
            id="history-version-note"
            className="dialog-input"
            type="text"
            autoComplete="off"
            placeholder={t('What changed?', 'Was hat sich geändert?')}
            value={versionNote}
            disabled={busy}
            onChange={event => setVersionNote(event.target.value)}
          />
          {saveError && <p className="dialog-error" role="alert">{saveError}</p>}
          <div className="history-save-actions">
            <button
              className="button"
              data-size="small"
              type="button"
              disabled={busy}
              onClick={() => {
                setSaveOpen(false)
                setSaveError(undefined)
                setVersionName('')
                setVersionNote('')
              }}
            >
              {t('Cancel', 'Abbrechen')}
            </button>
            <button
              className="button"
              data-variant="primary"
              data-size="small"
              type="submit"
              disabled={busy || versionName.trim() === ''}
            >
              {busy ? t('Saving…', 'Wird gespeichert…') : t('Save version', 'Version speichern')}
            </button>
          </div>
        </form>
      ) : (
        <div className="history-toolbar">
          <button
            className="button"
            data-variant="primary"
            data-size="small"
            type="button"
            disabled={busy}
            onClick={() => {
              setSaveOpen(true)
              setSaveError(undefined)
              setChangelog(undefined)
              setVersionName(nextVersionName(entries ?? []))
              setVersionNote('')
            }}
          >
            {t('Save version', 'Version speichern')}
          </button>
          <button
            className="button"
            data-size="small"
            type="button"
            disabled={!latestVersion || busy}
            title={latestVersion ? undefined : t('Save a version to compare since then.', 'Lege eine Version an, um seitdem zu vergleichen.')}
            onClick={sinceLastVersion}
          >
            {t('Since last version', 'Seit letzter Version')}
          </button>
          <button
            className="button"
            data-size="small"
            type="button"
            disabled={busy || entries === null}
            onClick={() => void showChangelog()}
          >
            {t('Changelog', 'Changelog')}
          </button>
        </div>
      )}
      {!saveOpen && !latestVersion && (
        <p className="history-hint">{t('No saved versions yet. Save a version to compare since then.', 'Noch keine Version gespeichert. Lege eine Version an, um seitdem zu vergleichen.')}</p>
      )}
      {changelog !== undefined && (
        <div className="history-changelog">
          <div className="history-changelog-head">
            <span className="history-changelog-title">{t('Generated changelog', 'Erzeugter Changelog')}</span>
            <button className="button" data-size="small" type="button" onClick={() => void copyChangelog()}>
              {t('Copy', 'Kopieren')}
            </button>
            <button className="button" data-size="small" type="button" onClick={() => setChangelog(undefined)}>
              {t('Close', 'Schließen')}
            </button>
          </div>
          <textarea className="history-changelog-text" readOnly value={changelog} aria-label={t('Generated changelog', 'Erzeugter Changelog')} />
        </div>
      )}
      {selectedIds.length === 2 && (
        <div className="history-selection">
          <span>{t('2 versions selected', '2 Versionen ausgewählt')}</span>
          <button className="button" data-size="small" type="button" disabled={busy} onClick={compareSelected}>
            {t('Compare selected', 'Ausgewählte vergleichen')}
          </button>
        </div>
      )}
      {listError && <p className="dialog-error" role="alert">{listError}</p>}
      {entries === null && !listError && <p className="history-loading">{t('Loading history…', 'Verlauf wird geladen…')}</p>}
      {entries !== null && entries.length === 0 && !listError && (
        <div className="history-empty">
          <p className="history-empty-title">{t('No versions yet', 'Noch keine Versionen')}</p>
          <p className="history-empty-text">
            {t('Wisch keeps a history entry when you save a version, export a PDF or let an agent edit the document.', 'Wisch speichert einen Verlaufseintrag, wenn du eine Version anlegst, eine PDF exportierst oder einen Agenten am Dokument arbeiten lässt.')}
          </p>
        </div>
      )}
      {entries !== null && entries.length > 0 && (
        <ol className="history-list" aria-label={t('Versions', 'Versionen')}>
          {entries.map(entry => {
            const primary = entry.name?.trim() || entry.note?.trim()
            const detail = historyEntryDetail(entry)
            const label = entryLabel(entry, t)
            const selected = selectedIds.includes(entry.id)
            return (
              <li key={entry.id} className="history-entry" data-kind={entry.kind} data-entry-id={entry.id}>
                <div className="history-entry-meta">
                  <span className="history-kind">
                    <span className="history-kind-icon" aria-hidden="true">{kindIcon(entry.kind)}</span>
                    {entryLabel({ kind: entry.kind }, t)}
                  </span>
                  <time className="history-time" dateTime={entry.createdAt}>{entryTime(entry.createdAt, t)}</time>
                </div>
                {primary && <p className="history-entry-name">{primary}</p>}
                {detail && <p className="history-entry-note">{detail}</p>}
                <div className="history-entry-actions">
                  <button
                    className="button"
                    data-size="small"
                    type="button"
                    disabled={busy}
                    aria-label={t(`Compare with current: ${label}`, `Mit aktueller Version vergleichen: ${label}`)}
                    onClick={() => void startCompare(entry.id, 'current')}
                  >
                    {t('Compare with current', 'Mit aktueller Version vergleichen')}
                  </button>
                  <label className="history-select">
                    <input
                      type="checkbox"
                      className="dialog-checkbox"
                      checked={selected}
                      disabled={!selected && selectedIds.length >= 2}
                      aria-label={t(`Select ${label} for comparison`, `${label} zum Vergleichen auswählen`)}
                      onChange={() => toggleSelected(entry.id)}
                    />
                    <span>{t('Select', 'Auswählen')}</span>
                  </label>
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </>
  )

  const renderCompare = () => {
    if (!compare) return null
    const fromLabel = entryLabel(compare.from, t)
    if (compare.status === 'loading') {
      return (
        <div className="history-compare">
          <button className="button" data-variant="quiet" data-size="small" type="button" onClick={backToList}>
            {t('← All versions', '← Alle Versionen')}
          </button>
          <p className="history-loading">{t('Comparing', 'Vergleiche')} {compareTitle(compare.from, compare.to, t)}…</p>
        </div>
      )
    }
    if (compare.status === 'error') {
      return (
        <div className="history-compare">
          <button className="button" data-variant="quiet" data-size="small" type="button" onClick={backToList}>
            {t('← All versions', '← Alle Versionen')}
          </button>
          <p className="dialog-error" role="alert">{compare.message}</p>
        </div>
      )
    }

    const { from, to, view } = compare
    const toCurrent = to === 'current'
    const toLabel = toCurrent ? t('Current', 'Aktuell') : entryLabel(to, t)

    return (
      <div className="history-compare">
        <div className="history-compare-head">
          <button className="button" data-variant="quiet" data-size="small" type="button" onClick={backToList}>
            {t('← All versions', '← Alle Versionen')}
          </button>
          <h3 className="history-compare-title">{compareTitle(from, to, t)}</h3>
          <p className="history-compare-note">{t('Profile, theme and layout changes are not included.', 'Änderungen an Profil, Design und Layout sind nicht enthalten.')}</p>
        </div>

        <section className="history-section" aria-label={t('Changed fields', 'Geänderte Felder')}>
          <h4 className="history-section-title">{t('Changed fields', 'Geänderte Felder')}</h4>
          {view.fieldsUnavailable ? (
            <p className="history-empty-line">{t('Frontmatter is not valid in one version, so fields could not be compared.', 'In einer Version ist das Frontmatter ungültig, daher konnten die Felder nicht verglichen werden.')}</p>
          ) : view.fields.length === 0 ? (
            <p className="history-empty-line">{t('No frontmatter changes.', 'Keine Änderungen im Frontmatter.')}</p>
          ) : (
            <ul className="history-fields">
              {view.fields.map(field => (
                <li key={field.path} className="history-field" data-field={field.path}>
                  <code className="history-field-text">{field.text}</code>
                  {toCurrent && (
                    <button
                      className="button"
                      data-size="small"
                      type="button"
                      disabled={busy}
                      aria-label={t(`Restore field ${field.path}`, `Feld ${field.path} wiederherstellen`)}
                      onClick={() => void restoreOneField(field.path)}
                    >
                      {t('Restore field', 'Feld wiederherstellen')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="history-section" aria-label={t('Text changes', 'Textänderungen')}>
          <h4 className="history-section-title">{t('Text', 'Text')}</h4>
          {view.changedIndexes.length === 0 ? (
            <p className="history-empty-line">{t('No text changes.', 'Keine Textänderungen.')}</p>
          ) : (
            <>
              <div className="history-diff" aria-label={t('Word-level text diff', 'Wortweiser Textvergleich')}>
                {view.segments.map(segment => {
                  if (segment.kind === 'equal') {
                    return <span key={segment.index} className="history-diff-equal">{segment.value}</span>
                  }
                  const added = segment.kind === 'added'
                  const checked = selectedText.includes(segment.index)
                  return (
                    <label
                      key={segment.index}
                      className="history-diff-change"
                      data-checked={toCurrent ? (checked ? '' : undefined) : ''}
                    >
                      {toCurrent && (
                        <input
                          type="checkbox"
                          className="history-diff-check"
                          checked={checked}
                          disabled={busy}
                          aria-label={t(`Restore text change ${segment.changeNumber}`, `Textänderung ${segment.changeNumber} wiederherstellen`)}
                          onChange={() => setSelectedText(previous => toggleTextSelection(previous, segment.index))}
                        />
                      )}
                      {added
                        ? <ins className="diff-added">{segment.value}</ins>
                        : <del className="diff-removed">{segment.value}</del>}
                    </label>
                  )
                })}
              </div>
              {toCurrent && (
                <div className="history-text-actions">
                  <span className="history-selection-count">
                    {t(`${selectedText.length} of ${view.changedIndexes.length} changes selected`, `${selectedText.length} von ${view.changedIndexes.length} Änderungen ausgewählt`)}
                  </span>
                  <button
                    className="button"
                    data-size="small"
                    type="button"
                    disabled={busy || selectedText.length === 0}
                    onClick={() => void restoreSelectedText()}
                  >
                    {t('Restore selected text changes', 'Ausgewählte Textänderungen wiederherstellen')}
                  </button>
                </div>
              )}
            </>
          )}
        </section>

        {actionError && <p className="dialog-error" role="alert">{actionError}</p>}

        {confirm ? (
          <div className="history-confirm" role="alertdialog" aria-label={t('Confirm restore', 'Wiederherstellen bestätigen')}>
            <p>
              {t(`Restore the whole document to “${confirm.label}”? The current text is replaced. History keeps every version.`, `Das gesamte Dokument auf „${confirm.label}“ zurücksetzen? Der aktuelle Text wird ersetzt. Der Verlauf behält jede Version.`)}
            </p>
            <div className="history-confirm-actions">
              <button
                className="button"
                data-size="small"
                type="button"
                disabled={busy}
                onClick={() => setConfirm(null)}
              >
                {t('Cancel', 'Abbrechen')}
              </button>
              <button
                className="button"
                data-variant="primary"
                data-size="small"
                type="button"
                disabled={busy}
                onClick={() => void restoreWhole(confirm.entryId, confirm.label)}
              >
                {busy ? t('Restoring…', 'Wird wiederhergestellt…') : t('Restore whole document', 'Gesamtes Dokument wiederherstellen')}
              </button>
            </div>
          </div>
        ) : (
          <div className="history-compare-actions">
            {toCurrent ? (
              <button
                className="button"
                type="button"
                disabled={busy}
                onClick={() => setConfirm({ entryId: from.id, label: fromLabel })}
              >
                {t('Restore this version', 'Diese Version wiederherstellen')}
              </button>
            ) : (
              <>
                <button
                  className="button"
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirm({ entryId: from.id, label: `${fromLabel} (${formatHistoryTime(from.createdAt)})` })}
                >
                  {t('Restore older version', 'Ältere Version wiederherstellen')}
                </button>
                <button
                  className="button"
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirm({ entryId: to.id, label: `${toLabel} (${formatHistoryTime(to.createdAt)})` })}
                >
                  {t('Restore newer version', 'Neuere Version wiederherstellen')}
                </button>
              </>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="sheet-backdrop" />
        <Dialog.Popup className="history-sheet" aria-labelledby="history-title">
          <header className="history-head">
            <Dialog.Title className="history-title" id="history-title">
              <span className="history-title-icon" aria-hidden="true"><HistoryIcon /></span>
              {t('History', 'Verlauf')}
            </Dialog.Title>
            <Dialog.Close className="icon-button history-close" aria-label={t('Close history', 'Verlauf schließen')}>
              <span aria-hidden="true">×</span>
            </Dialog.Close>
          </header>
          <div className="history-body">
            {notice && <p className="history-notice" role="status">{notice}</p>}
            {compare ? renderCompare() : renderList()}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
