import { Dialog } from '@base-ui/react/dialog'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  listEntries,
  recordEntry,
  type HistoryEntry,
  type HistoryEntryKind,
} from '../core/history'
import { compareEntries, latestSentEntry, type CompareResult } from '../core/history/compare'
import { restoreEntry, restoreField, restoreTextChanges } from '../core/history/restore'
import type { StorageProvider } from '../core/storage'
import {
  buildDiffView,
  formatHistoryTime,
  historyEntryDetail,
  historyEntryLabel,
  historyKindLabel,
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

function restoreErrorMessage(error: { code?: string } | undefined): string {
  switch (error?.code) {
    case 'stale':
    case 'conflict': return 'The file changed outside Wisch. Try again.'
    case 'permission-lost': return 'Wisch lost access to this folder.'
    case 'not-found': return 'That version is no longer available.'
    case 'invalid-path': return 'The file path is not valid.'
    default: return 'The version could not be restored.'
  }
}

function compareTitle(from: HistoryEntry, to: CompareTo): string {
  const fromLabel = historyEntryLabel(from)
  if (to === 'current') return `${fromLabel} → Current`
  return `${fromLabel} → ${historyEntryLabel(to)}`
}

export interface HistoryPanelProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  provider: StorageProvider
  path: string
  /** Saves pending edits so a version or compare uses the exact editor text. */
  flush: () => Promise<FlushResult>
  /** Closes the panel and opens "Mark as sent". */
  onMarkSent?: () => void
  /** Bumped when history changed outside the panel (for example a PDF export). */
  revision?: number
}

/**
 * History side sheet: newest-first entries with a "Save version" prompt, a
 * "Since sent" shortcut, compare-with-current and two-version compare, and
 * whole, field or text-change restores.
 */
export function HistoryPanel({ open, onOpenChange, provider, path, flush, onMarkSent, revision = 0 }: HistoryPanelProps) {
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null)
  const [listError, setListError] = useState<string>()
  const [latestSent, setLatestSent] = useState<HistoryEntry | null>(null)
  const [compare, setCompare] = useState<CompareState | null>(null)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [selectedText, setSelectedText] = useState<number[]>([])
  const [confirm, setConfirm] = useState<ConfirmState | null>(null)
  const [saveOpen, setSaveOpen] = useState(false)
  const [versionName, setVersionName] = useState('')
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
        setListError(undefined)
      } else {
        setEntries([])
        setListError(listed.error.code === 'permission-lost'
          ? 'Wisch lost access to this folder.'
          : 'History could not be loaded.')
      }
    } catch {
      setEntries([])
      setListError('History could not be loaded.')
    }
  }, [provider, path])

  const refreshSent = useCallback(async () => {
    try {
      setLatestSent(await latestSentEntry(provider, path))
    } catch {
      setLatestSent(null)
    }
  }, [provider, path])

  // Each opening starts at the list with fresh entries and a fresh sent lookup.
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
    setSaveError(undefined)
    setBusy(false)
    setActionError(undefined)
    setNotice(undefined)
    void refresh()
    void refreshSent()
  }, [open, refresh, refreshSent])

  useEffect(() => {
    if (saveOpen) nameRef.current?.focus()
  }, [saveOpen])

  // Keep an open panel current when an action outside it records a history entry.
  useEffect(() => {
    if (!open || revision === 0) return
    void refresh()
    void refreshSent()
  }, [revision, open, refresh, refreshSent])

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
        message: error instanceof Error ? error.message : 'The versions could not be compared.',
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
        message: error instanceof Error ? error.message : 'The versions could not be compared.',
      })
    }
  }

  const sinceSent = () => {
    if (!latestSent) return
    void startCompare(latestSent.id, 'current')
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
      setSaveError('Give the version a name.')
      return
    }
    setBusy(true)
    setSaveError(undefined)
    try {
      const flushed = await flush()
      if (!flushed.ok) {
        setSaveError(flushed.message)
        return
      }
      const recorded = await recordEntry(provider, path, flushed.source, { kind: 'named', name, now: new Date() })
      if (!recorded.ok) {
        setSaveError(recorded.error.code === 'permission-lost'
          ? 'Wisch lost access to this folder.'
          : 'The version could not be saved.')
        return
      }
      if (!recorded.value) {
        setSaveError('The version could not be saved.')
        return
      }
      setVersionName('')
      setSaveOpen(false)
      await refresh()
      setNotice(`Saved version “${name}”.`)
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'The version could not be saved.')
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
          ? 'Wisch lost access to this folder.'
          : 'The document could not be read.',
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
        setActionError(restoreErrorMessage(result.error))
        return
      }
      await refresh()
      setConfirm(null)
      compareSeq.current += 1
      setCompare(null)
      setSelectedIds([])
      setSelectedText([])
      setNotice(`Restored “${label}”. A new entry was added to history.`)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'The version could not be restored.')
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
        setActionError(restoreErrorMessage(result.error))
        return
      }
      await refresh()
      setNotice(`Restored field ${fieldPath} from ${historyEntryLabel(from)}.`)
      await recompute(from, result.value.source as string)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'The field could not be restored.')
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
        setActionError(restoreErrorMessage(result.error))
        return
      }
      await refresh()
      setNotice(indexes.length === 1
        ? `Restored 1 text change from ${historyEntryLabel(from)}.`
        : `Restored ${indexes.length} text changes from ${historyEntryLabel(from)}.`)
      await recompute(from, result.value.source as string)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'The text changes could not be restored.')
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
          <label className="dialog-label" htmlFor="history-version-name">Version name</label>
          <input
            id="history-version-name"
            className="dialog-input"
            type="text"
            autoComplete="off"
            ref={nameRef}
            placeholder="Before sending to Stadt Wien"
            value={versionName}
            disabled={busy}
            onChange={event => {
              setVersionName(event.target.value)
              setSaveError(undefined)
            }}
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
              }}
            >
              Cancel
            </button>
            <button
              className="button"
              data-variant="primary"
              data-size="small"
              type="submit"
              disabled={busy || versionName.trim() === ''}
            >
              {busy ? 'Saving…' : 'Save version'}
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
              setVersionName('')
            }}
          >
            Save version
          </button>
          <button
            className="button"
            data-size="small"
            type="button"
            disabled={!latestSent || busy}
            title={latestSent ? undefined : 'Mark the document as sent to compare since then.'}
            onClick={sinceSent}
          >
            Since sent
          </button>
          {onMarkSent && (
            <button
              className="button"
              data-size="small"
              type="button"
              disabled={busy}
              onClick={() => {
                onOpenChange(false)
                onMarkSent()
              }}
            >
              Mark as sent…
            </button>
          )}
        </div>
      )}
      {!saveOpen && !latestSent && (
        <p className="history-hint">Nothing sent yet. Mark the document as sent to compare since then.</p>
      )}
      {selectedIds.length === 2 && (
        <div className="history-selection">
          <span>2 versions selected</span>
          <button className="button" data-size="small" type="button" disabled={busy} onClick={compareSelected}>
            Compare selected
          </button>
        </div>
      )}
      {listError && <p className="dialog-error" role="alert">{listError}</p>}
      {entries === null && !listError && <p className="history-loading">Loading history…</p>}
      {entries !== null && entries.length === 0 && !listError && (
        <div className="history-empty">
          <p className="history-empty-title">No versions yet</p>
          <p className="history-empty-text">
            Wisch keeps a version when you save one, mark the document as sent, export a PDF or let an
            agent edit it.
          </p>
        </div>
      )}
      {entries !== null && entries.length > 0 && (
        <ol className="history-list" aria-label="Versions">
          {entries.map(entry => {
            const primary = entry.name?.trim() || entry.note?.trim()
            const detail = historyEntryDetail(entry)
            const label = historyEntryLabel(entry)
            const selected = selectedIds.includes(entry.id)
            return (
              <li key={entry.id} className="history-entry" data-kind={entry.kind} data-entry-id={entry.id}>
                <div className="history-entry-meta">
                  <span className="history-kind">
                    <span className="history-kind-icon" aria-hidden="true">{kindIcon(entry.kind)}</span>
                    {historyKindLabel(entry.kind)}
                  </span>
                  <time className="history-time" dateTime={entry.createdAt}>{formatHistoryTime(entry.createdAt)}</time>
                </div>
                {primary && <p className="history-entry-name">{primary}</p>}
                {detail && <p className="history-entry-note">{detail}</p>}
                <div className="history-entry-actions">
                  <button
                    className="button"
                    data-size="small"
                    type="button"
                    disabled={busy}
                    aria-label={`Compare with current: ${label}`}
                    onClick={() => void startCompare(entry.id, 'current')}
                  >
                    Compare with current
                  </button>
                  <label className="history-select">
                    <input
                      type="checkbox"
                      className="dialog-checkbox"
                      checked={selected}
                      disabled={!selected && selectedIds.length >= 2}
                      aria-label={`Select ${label} for comparison`}
                      onChange={() => toggleSelected(entry.id)}
                    />
                    <span>Select</span>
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
    const fromLabel = historyEntryLabel(compare.from)
    if (compare.status === 'loading') {
      return (
        <div className="history-compare">
          <button className="button" data-variant="quiet" data-size="small" type="button" onClick={backToList}>
            ← All versions
          </button>
          <p className="history-loading">Comparing {compareTitle(compare.from, compare.to)}…</p>
        </div>
      )
    }
    if (compare.status === 'error') {
      return (
        <div className="history-compare">
          <button className="button" data-variant="quiet" data-size="small" type="button" onClick={backToList}>
            ← All versions
          </button>
          <p className="dialog-error" role="alert">{compare.message}</p>
        </div>
      )
    }

    const { from, to, view } = compare
    const toCurrent = to === 'current'
    const toLabel = toCurrent ? 'Current' : historyEntryLabel(to)

    return (
      <div className="history-compare">
        <div className="history-compare-head">
          <button className="button" data-variant="quiet" data-size="small" type="button" onClick={backToList}>
            ← All versions
          </button>
          <h3 className="history-compare-title">{compareTitle(from, to)}</h3>
          <p className="history-compare-note">Profile, theme and layout changes are not included.</p>
        </div>

        <section className="history-section" aria-label="Changed fields">
          <h4 className="history-section-title">Changed fields</h4>
          {view.fieldsUnavailable ? (
            <p className="history-empty-line">Frontmatter is not valid in one version, so fields could not be compared.</p>
          ) : view.fields.length === 0 ? (
            <p className="history-empty-line">No frontmatter changes.</p>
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
                      aria-label={`Restore field ${field.path}`}
                      onClick={() => void restoreOneField(field.path)}
                    >
                      Restore field
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="history-section" aria-label="Text changes">
          <h4 className="history-section-title">Text</h4>
          {view.changedIndexes.length === 0 ? (
            <p className="history-empty-line">No text changes.</p>
          ) : (
            <>
              <div className="history-diff" aria-label="Word-level text diff">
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
                          aria-label={`Restore text change ${segment.changeNumber}`}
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
                    {selectedText.length} of {view.changedIndexes.length} changes selected
                  </span>
                  <button
                    className="button"
                    data-size="small"
                    type="button"
                    disabled={busy || selectedText.length === 0}
                    onClick={() => void restoreSelectedText()}
                  >
                    Restore selected text changes
                  </button>
                </div>
              )}
            </>
          )}
        </section>

        {actionError && <p className="dialog-error" role="alert">{actionError}</p>}

        {confirm ? (
          <div className="history-confirm" role="alertdialog" aria-label="Confirm restore">
            <p>
              Restore the whole document to “{confirm.label}”? The current text is replaced. History keeps
              every version.
            </p>
            <div className="history-confirm-actions">
              <button
                className="button"
                data-size="small"
                type="button"
                disabled={busy}
                onClick={() => setConfirm(null)}
              >
                Cancel
              </button>
              <button
                className="button"
                data-variant="primary"
                data-size="small"
                type="button"
                disabled={busy}
                onClick={() => void restoreWhole(confirm.entryId, confirm.label)}
              >
                {busy ? 'Restoring…' : 'Restore whole document'}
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
                Restore this version
              </button>
            ) : (
              <>
                <button
                  className="button"
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirm({ entryId: from.id, label: `${fromLabel} (${formatHistoryTime(from.createdAt)})` })}
                >
                  Restore older version
                </button>
                <button
                  className="button"
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirm({ entryId: to.id, label: `${toLabel} (${formatHistoryTime(to.createdAt)})` })}
                >
                  Restore newer version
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
              History
            </Dialog.Title>
            <Dialog.Close className="icon-button history-close" aria-label="Close history">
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
