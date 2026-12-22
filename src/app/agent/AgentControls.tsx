import { useState } from 'react'
import type { AgentActivityEntry, PreparedExport, UndoResult } from './bridge'

/** Makes the browser download a PDF the agent prepared. Must run from a user click. */
function downloadPdf(pdf: Uint8Array, label: string) {
  const url = URL.createObjectURL(new Blob([pdf.slice()], { type: 'application/pdf' }))
  const link = Object.assign(document.createElement('a'), {
    href: url,
    download: `${label.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'document'}.pdf`,
  })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Shown when `prepare_export` has rendered a PDF for the open document. */
export function PreparedPdfButton({ prepared, label }: { prepared: PreparedExport; label: string }) {
  return (
    <button
      className="button"
      data-variant="primary"
      type="button"
      onClick={() => downloadPdf(prepared.pdf, label)}
    >
      PDF ready — Download
    </button>
  )
}

/** Restores the source before the most recent agent edit. */
export function UndoAgentEditButton({ onUndo, disabled }: { onUndo: () => Promise<UndoResult>; disabled?: boolean }) {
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
      Undo agent edit
    </button>
  )
}

function activityLabel(entry: AgentActivityEntry): string {
  if (entry.status === 'running') return 'Running…'
  if (entry.status === 'ok') return 'Done'
  return entry.message ? `Failed: ${entry.message}` : 'Failed'
}

/** Small live list of recent agent tool calls. */
export function AgentActivityList({ activity }: { activity: readonly AgentActivityEntry[] }) {
  if (activity.length === 0) {
    return <p className="agent-activity-empty">No agent actions yet.</p>
  }
  return (
    <ol className="agent-activity">
      {activity.map(entry => (
        <li key={entry.id} className="agent-activity-item" data-status={entry.status}>
          <span className="agent-activity-tool">{entry.tool === 'undo' ? 'undo agent edit' : entry.tool}</span>
          {entry.path && <span className="agent-activity-path">{entry.path}</span>}
          <span className="agent-activity-status">{activityLabel(entry)}</span>
        </li>
      ))}
    </ol>
  )
}
