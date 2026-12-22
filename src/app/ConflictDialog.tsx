import { Dialog } from '@base-ui/react/dialog'
import { useEffect, useState } from 'react'
import { useT } from './preferences'
import type { ConflictView, ResolveChoice, ResolveOutcome } from './useDocument'

/**
 * Conflict view: both versions side by side. The Wisch/draft side is editable,
 * the file's version is read-only, and the user chooses which to keep or
 * saves Wisch's version as a copy. It never closes without a choice.
 */
export function ConflictDialog({ conflict, path, onResolve }: {
  conflict: ConflictView
  path: string
  onResolve: (choice: ResolveChoice, mine?: string) => Promise<ResolveOutcome>
}) {
  const t = useT()
  const [mine, setMine] = useState(conflict.mine)
  const [busy, setBusy] = useState<ResolveChoice | null>(null)
  const [error, setError] = useState<string>()

  useEffect(() => {
    setMine(conflict.mine)
  }, [conflict.mine])

  async function choose(choice: ResolveChoice) {
    setBusy(choice)
    setError(undefined)
    try {
      const result = await onResolve(choice, mine)
      if (!result.ok) setError(result.message)
    } finally {
      setBusy(null)
    }
  }

  const draft = conflict.kind === 'draft'
  const deleted = conflict.theirs === null
  const title = draft
    ? t('Unsaved draft found', 'Ungespeicherter Entwurf gefunden')
    : deleted
      ? t('Deleted outside Wisch', 'Außerhalb von Wisch gelöscht')
      : t('Changed outside Wisch', 'Außerhalb von Wisch geändert')

  return (
    <Dialog.Root open onOpenChange={() => {}}>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="dialog dialog-conflict" aria-labelledby="conflict-title">
          <Dialog.Title className="dialog-title" id="conflict-title">{title}</Dialog.Title>
          <Dialog.Description className="dialog-text">
            {draft
              ? t(`“${path}” has an unsaved draft in this browser that differs from the saved file. Choose which version to keep.`, `Für „${path}“ gibt es in diesem Browser einen ungespeicherten Entwurf, der von der gespeicherten Datei abweicht. Wähle, welche Version bleiben soll.`)
              : deleted
                ? t(`“${path}” was deleted outside Wisch while you had unsaved edits. Keep your version, or save it as a copy.`, `„${path}“ wurde außerhalb von Wisch gelöscht, während du ungespeicherte Änderungen hattest. Behalte deine Version oder speichere sie als Kopie.`)
                : t(`“${path}” changed outside Wisch while you had unsaved edits. Choose which version to keep.`, `„${path}“ wurde außerhalb von Wisch geändert, während du ungespeicherte Änderungen hattest. Wähle, welche Version bleiben soll.`)}
          </Dialog.Description>

          <div className="conflict-columns">
            <div className="conflict-column">
              <label className="conflict-label" htmlFor="conflict-mine">
                {draft ? t('Your draft (editable)', 'Dein Entwurf (bearbeitbar)') : t('Your version (editable)', 'Deine Version (bearbeitbar)')}
              </label>
              <textarea
                id="conflict-mine"
                className="dialog-textarea conflict-textarea"
                aria-label={t('Your version', 'Deine Version')}
                spellCheck={false}
                rows={14}
                value={mine}
                onChange={event => setMine(event.target.value)}
              />
            </div>
            <div className="conflict-column">
              <span className="conflict-label">
                {draft ? t('Saved file (read-only)', 'Gespeicherte Datei (schreibgeschützt)') : t('Their version (read-only)', 'Andere Version (schreibgeschützt)')}
              </span>
              {conflict.theirs === null ? (
                <div className="conflict-missing" role="note">{t('The file was deleted outside Wisch.', 'Die Datei wurde außerhalb von Wisch gelöscht.')}</div>
              ) : (
                <textarea
                  className="dialog-textarea conflict-textarea"
                  aria-label={t('Their version', 'Andere Version')}
                  spellCheck={false}
                  rows={14}
                  readOnly
                  value={conflict.theirs}
                />
              )}
            </div>
          </div>

          {error && <p className="dialog-error" role="alert">{error}</p>}

          <div className="dialog-actions">
            <button
              className="button"
              type="button"
              disabled={busy !== null}
              onClick={() => void choose('keep-theirs')}
            >
              {t('Keep theirs', 'Andere behalten')}
            </button>
            <button
              className="button"
              type="button"
              disabled={busy !== null}
              onClick={() => void choose('keep-copy')}
            >
              {t('Keep both (save copy)', 'Beide behalten (Kopie speichern)')}
            </button>
            <button
              className="button"
              data-variant="primary"
              type="button"
              disabled={busy !== null}
              onClick={() => void choose('keep-mine')}
            >
              {t('Keep mine', 'Meine behalten')}
            </button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
