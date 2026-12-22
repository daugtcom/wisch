import type { Problem } from './preview-source'
import { Stamp } from './Stamp'
import type { SaveState } from './useDocument'

const SAVE_LABEL: Record<SaveState, string> = {
  saved: 'Saved',
  unsaved: 'Edited',
  saving: 'Saving…',
  'updated-outside': 'Updated outside Wisch',
  conflict: 'Changed outside Wisch, not saved',
  deleted: 'Deleted outside Wisch',
  failed: 'Not saved',
}

export function StatusBar({ problems, save }: { problems?: readonly Problem[]; save?: SaveState }) {
  const errors = problems?.filter(problem => problem.severity === 'error').length ?? 0
  const count = problems?.length ?? 0
  return (
    <footer className="statusbar">
      <div className="status-problems" role="status">
        {problems === undefined ? null : count === 0 ? (
          <Stamp />
        ) : (
          <span className="status-count" data-severity={errors ? 'error' : 'warning'} title={problems.map(p => p.message).join('\n')}>
            <span className="status-dot" aria-hidden="true" />
            {count === 1 ? '1 problem' : `${count} problems`}
          </span>
        )}
      </div>
      <span className="status-save" role="status" data-state={save}>
        {save ? SAVE_LABEL[save] : ''}
      </span>
      <span className="status-agent">No agent connected</span>
    </footer>
  )
}
