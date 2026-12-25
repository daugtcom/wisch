import { useState } from 'react'
import { downloadPdf } from '../download'
import { useT } from '../preferences'
import type { AgentActivityEntry, PreparedExport, UndoResult } from './bridge'

/** Shown when `prepare_export` has rendered a PDF for the open document. */
export function PreparedPdfButton({ prepared, expire, label }: {
  prepared: PreparedExport
  /** True when the PDF is from an earlier day and has been dropped. */
  expire: () => boolean
  label: string
}) {
  const t = useT()
  return (
    <button
      className="button"
      data-variant="primary"
      type="button"
      onClick={() => { if (!expire()) downloadPdf(prepared.pdf, label) }}
    >
      {t('Download ready PDF', 'Bereites PDF herunterladen')}
    </button>
  )
}

/** Restores the source before the most recent agent edit. */
export function UndoAgentEditButton({ onUndo, disabled }: { onUndo: () => Promise<UndoResult>; disabled?: boolean }) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  async function undo() {
    setBusy(true)
    try {
      await onUndo()
    } finally {
      setBusy(false)
    }
  }
  return (
    <button
      className="button"
      type="button"
      disabled={busy || disabled}
      onClick={() => void undo()}
    >
      {t('Undo agent edit', 'Agent-Änderung rückgängig machen')}
    </button>
  )
}

function activityLabel(entry: AgentActivityEntry, t: ReturnType<typeof useT>): string {
  if (entry.status === 'running') return t('Running…', 'Läuft…')
  if (entry.status === 'ok') return t('Done', 'Erledigt')
  return entry.message ? t(`Failed: ${entry.message}`, `Fehlgeschlagen: ${entry.message}`) : t('Failed', 'Fehlgeschlagen')
}

/** Small live list of recent agent tool calls. */
export function AgentActivityList({ activity }: { activity: readonly AgentActivityEntry[] }) {
  const t = useT()
  if (activity.length === 0) {
    return <p className="agent-activity-empty">{t('No agent actions yet.', 'Noch keine Agent-Aktionen.')}</p>
  }
  return (
    <ol className="agent-activity">
      {activity.map(entry => (
        <li key={entry.id} className="agent-activity-item" data-status={entry.status}>
          <span className="agent-activity-tool">{entry.tool === 'undo' ? t('undo agent edit', 'Agent-Änderung rückgängig') : entry.tool}</span>
          {entry.path && <span className="agent-activity-path">{entry.path}</span>}
          <span className="agent-activity-status">{activityLabel(entry, t)}</span>
        </li>
      ))}
    </ol>
  )
}
