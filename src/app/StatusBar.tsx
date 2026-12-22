import { Popover } from '@base-ui/react/popover'
import type { HistoryEntry } from '../core/history'
import { AgentActivityList } from './agent/AgentControls'
import type { AgentActivityEntry } from './agent/bridge'
import { Credit } from './Credit'
import { HistoryIcon } from './icons'
import { ProblemsPopover } from './ProblemsPopover'
import type { Problem } from './problems'
import { sentStatusLabel } from './sent'
import type { SaveState } from './useDocument'

const SAVE_LABEL: Record<SaveState, string> = {
  saved: 'Saved',
  unsaved: 'Unsaved',
  saving: 'Saving…',
  'updated-outside': 'Updated outside Wisch',
  conflict: 'Conflict',
  deleted: 'Deleted outside Wisch',
  failed: 'Not saved',
}

export interface AgentStatus {
  connected: boolean
  activity: readonly AgentActivityEntry[]
}

function AgentStatusView({ agent }: { agent?: AgentStatus }) {
  if (!agent?.connected) {
    return <span className="status-agent">No agent connected</span>
  }
  return (
    <Popover.Root>
      <Popover.Trigger className="status-agent status-agent-button" data-connected="">
        Agent connected
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="positioner" sideOffset={8} align="end">
          <Popover.Popup className="agent-panel">
            <Popover.Title className="pane-title">Agent activity</Popover.Title>
            <AgentActivityList activity={agent.activity} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

export function StatusBar({ problems, save, sent, agent, problemsOpen = false, onProblemsOpenChange, onSelectProblem, onOpenHistory }: {
  problems?: readonly Problem[]
  save?: SaveState
  /** Latest `sent` history entry, shown as "Sent <date>". */
  sent?: HistoryEntry | null
  agent?: AgentStatus
  problemsOpen?: boolean
  onProblemsOpenChange?: (open: boolean) => void
  onSelectProblem?: (problem: Problem) => void
  /** Opens the History panel; omitted on screens without an open document. */
  onOpenHistory?: () => void
}) {
  const errors = problems?.filter(problem => problem.severity === 'error').length ?? 0
  const count = problems?.length ?? 0
  return (
    <footer className="statusbar">
      <div className="status-left">
        <span className="status-save" role="status" data-state={save}>
          {save ? SAVE_LABEL[save] : ''}
        </span>
        {problems !== undefined && count > 0 && (
          <Popover.Root open={problemsOpen} onOpenChange={onProblemsOpenChange}>
            <Popover.Trigger
              className="status-count status-count-button"
              data-severity={errors ? 'error' : 'warning'}
              title="Open problems"
            >
              <span className="status-dot" aria-hidden="true" />
              {count === 1 ? '1 problem' : `${count} problems`}
            </Popover.Trigger>
            <ProblemsPopover
              open={problemsOpen}
              problems={problems}
              onSelect={problem => onSelectProblem?.(problem)}
              side="top"
              align="start"
            />
          </Popover.Root>
        )}
        {sent && (
          <span className="status-sent" title={sent.note ?? sent.name}>
            {sentStatusLabel(sent)}
          </span>
        )}
        {onOpenHistory && (
          <button
            className="status-history"
            type="button"
            title="History"
            onClick={onOpenHistory}
          >
            <HistoryIcon />
            History
          </button>
        )}
      </div>
      <div className="status-right">
        <AgentStatusView agent={agent} />
        <span className="status-divider" aria-hidden="true" />
        <Credit />
      </div>
    </footer>
  )
}
