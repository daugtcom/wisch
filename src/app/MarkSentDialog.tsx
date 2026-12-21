import { Dialog } from '@base-ui/react/dialog'
import { useEffect, useRef, useState } from 'react'
import { isSentDate, localDateString, sentFileName } from './sent'

export interface MarkSentDialogInput {
  note: string
  date: string
  savePdf: boolean
}

export type MarkSentDialogOutcome = { ok: true } | { ok: false; message: string }

/**
 * "Mark as sent": optional note and date (today by default), plus saving the
 * PDF next to the document in folder workspaces. Existing PDFs are never
 * overwritten.
 */
export function MarkSentDialog({ open, onOpenChange, path, canSavePdf, blockingCount, onConfirm }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  path: string
  /** Only folder workspaces can write a PDF next to the document. */
  canSavePdf: boolean
  /** Problems that block PDF export. */
  blockingCount: number
  onConfirm: (input: MarkSentDialogInput) => Promise<MarkSentDialogOutcome>
}) {
  const [note, setNote] = useState('')
  const [date, setDate] = useState(() => localDateString())
  const [savePdf, setSavePdf] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const noteRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setNote('')
    setDate(localDateString())
    setSavePdf(false)
    setBusy(false)
    setError(undefined)
  }, [open])

  const validDate = isSentDate(date)
  const blocked = savePdf && canSavePdf && blockingCount > 0
  const canConfirm = validDate && !blocked && !busy

  async function confirm() {
    if (!canConfirm) return
    setBusy(true)
    setError(undefined)
    try {
      const result = await onConfirm({ note, date, savePdf: savePdf && canSavePdf })
      if (result.ok) onOpenChange(false)
      else setError(result.message)
    } finally {
      setBusy(false)
    }
  }

  const pdfName = validDate ? sentFileName(path, date) : sentFileName(path, 'YYYY-MM-DD')

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="dialog dialog-narrow" aria-labelledby="mark-sent-title" initialFocus={noteRef}>
          <Dialog.Title className="dialog-title" id="mark-sent-title">Mark as sent</Dialog.Title>
          <Dialog.Description className="dialog-text">
            Wisch keeps a copy of the document in history and remembers this as the version you sent.
          </Dialog.Description>

          <div className="dialog-field">
            <label className="dialog-label" htmlFor="mark-sent-note">Note (optional)</label>
            <input
              id="mark-sent-note"
              ref={noteRef}
              className="dialog-input"
              type="text"
              autoComplete="off"
              placeholder="Sent to Stadt Wien"
              value={note}
              onChange={event => {
                setNote(event.target.value)
                setError(undefined)
              }}
            />
          </div>

          <div className="dialog-field">
            <label className="dialog-label" htmlFor="mark-sent-date">Date sent</label>
            <input
              id="mark-sent-date"
              className="dialog-input dialog-date"
              type="date"
              required
              value={date}
              onChange={event => {
                setDate(event.target.value)
                setError(undefined)
              }}
            />
          </div>

          {canSavePdf && (
            <div className="dialog-check">
              <label className="dialog-check-label">
                <input
                  className="dialog-checkbox"
                  type="checkbox"
                  checked={savePdf}
                  onChange={event => {
                    setSavePdf(event.target.checked)
                    setError(undefined)
                  }}
                />
                <span>Also save the PDF next to the document</span>
              </label>
              {savePdf && (blocked ? (
                <p className="dialog-warning" role="alert">
                  The PDF cannot be saved while {blockingCount === 1 ? '1 problem blocks' : `${blockingCount} problems block`} export.
                  Fix {blockingCount === 1 ? 'it' : 'them'} or uncheck this option.
                </p>
              ) : (
                <p className="dialog-hint">
                  Saves as {pdfName} in the same folder. Existing files are never overwritten.
                </p>
              ))}
            </div>
          )}

          {error && <p className="dialog-error" role="alert">{error}</p>}

          <div className="dialog-actions">
            <Dialog.Close className="button">Cancel</Dialog.Close>
            <button
              className="button"
              data-variant="primary"
              type="button"
              disabled={!canConfirm}
              onClick={() => void confirm()}
            >
              {busy ? 'Marking…' : 'Mark as sent'}
            </button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
