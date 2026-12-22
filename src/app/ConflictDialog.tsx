import { Dialog } from '@base-ui/react/dialog'
import { useEffect, useState } from 'react'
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
    ? 'Unsaved draft found'
    : deleted
      ? 'Deleted outside Wisch'
      : 'Changed outside Wisch'

  return (
    <Dialog.Root open onOpenChange={() => {}}>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="dialog dialog-conflict" aria-labelledby="conflict-title">
          <Dialog.Title className="dialog-title" id="conflict-title">{title}</Dialog.Title>
          <Dialog.Description className="dialog-text">
            {draft
              ? `“${path}” has an unsaved draft in this browser that differs from the saved file. Choose which version to keep.`
              : deleted
                ? `“${path}” was deleted outside Wisch while you had unsaved edits. Keep your version, or save it as a copy.`
                : `“${path}” changed outside Wisch while you had unsaved edits. Choose which version to keep.`}
          </Dialog.Description>

          <div className="conflict-columns">
            <div className="conflict-column">
              <label className="conflict-label" htmlFor="conflict-mine">
                {draft ? 'Your draft (editable)' : 'Your version (editable)'}
              </label>
              <textarea
                id="conflict-mine"
                className="dialog-textarea conflict-textarea"
                aria-label="Your version"
                spellCheck={false}
                rows={14}
                value={mine}
                onChange={event => setMine(event.target.value)}
              />
            </div>
            <div className="conflict-column">
              <span className="conflict-label">
                {draft ? 'Saved file (read-only)' : 'Their version (read-only)'}
              </span>
              {conflict.theirs === null ? (
                <div className="conflict-missing" role="note">The file was deleted outside Wisch.</div>
              ) : (
                <textarea
                  className="dialog-textarea conflict-textarea"
                  aria-label="Their version"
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
              Keep theirs
            </button>
            <button
              className="button"
              type="button"
              disabled={busy !== null}
              onClick={() => void choose('keep-copy')}
            >
              Keep both (save copy)
            </button>
            <button
              className="button"
              data-variant="primary"
              type="button"
              disabled={busy !== null}
              onClick={() => void choose('keep-mine')}
            >
              Keep mine
            </button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
