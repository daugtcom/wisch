import { Dialog } from '@base-ui/react/dialog'
import { useEffect, useRef, useState } from 'react'
import { useT } from './preferences'
import { isSentDate, localDateString, sentFileName } from './sent'
import { useCoreQuery } from './core-hooks'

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
  const t = useT()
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

  const validDate = useCoreQuery([date], () => isSentDate(date)) ?? false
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
          <Dialog.Title className="dialog-title" id="mark-sent-title">{t('Mark as sent', 'Als gesendet markieren')}</Dialog.Title>
          <Dialog.Description className="dialog-text">
            {t('Wisch keeps a copy of the document in history and remembers this as the version you sent.', 'Wisch bewahrt eine Kopie des Dokuments im Verlauf auf und merkt sich diese Fassung als die gesendete Version.')}
          </Dialog.Description>

          <div className="dialog-field">
            <label className="dialog-label" htmlFor="mark-sent-note">{t('Note (optional)', 'Notiz (optional)')}</label>
            <input
              id="mark-sent-note"
              ref={noteRef}
              className="dialog-input"
              type="text"
              autoComplete="off"
              placeholder={t('Sent to Stadt Wien', 'Gesendet an Stadt Wien')}
              value={note}
              onChange={event => {
                setNote(event.target.value)
                setError(undefined)
              }}
            />
          </div>

          <div className="dialog-field">
            <label className="dialog-label" htmlFor="mark-sent-date">{t('Date sent', 'Sendedatum')}</label>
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
                <span>{t('Also save the PDF next to the document', 'PDF auch neben dem Dokument speichern')}</span>
              </label>
              {savePdf && (blocked ? (
                <p className="dialog-warning" role="alert">
                  {t(`The PDF cannot be saved while ${blockingCount === 1 ? '1 problem blocks' : `${blockingCount} problems block`} export. Fix ${blockingCount === 1 ? 'it' : 'them'} or uncheck this option.`, blockingCount === 1 ? 'Die PDF kann nicht gespeichert werden, solange 1 Problem den Export blockiert. Behebe es oder deaktiviere diese Option.' : `Die PDF kann nicht gespeichert werden, solange ${blockingCount} Probleme den Export blockieren. Behebe sie oder deaktiviere diese Option.`)}
                </p>
              ) : (
                <p className="dialog-hint">
                  {t(`Saves as ${pdfName} in the same folder. Existing files are never overwritten.`, `Wird als ${pdfName} im selben Ordner gespeichert. Vorhandene Dateien werden nie überschrieben.`)}
                </p>
              ))}
            </div>
          )}

          {error && <p className="dialog-error" role="alert">{error}</p>}

          <div className="dialog-actions">
            <Dialog.Close className="button">{t('Cancel', 'Abbrechen')}</Dialog.Close>
            <button
              className="button"
              data-variant="primary"
              type="button"
              disabled={!canConfirm}
              onClick={() => void confirm()}
            >
              {busy ? t('Marking…', 'Wird markiert…') : t('Mark as sent', 'Als gesendet markieren')}
            </button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
