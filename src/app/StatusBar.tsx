import { Popover } from '@base-ui/react/popover'
import { AgentActivityList } from './agent/AgentControls'
import type { AgentActivityEntry } from './agent/bridge'
import { Credit } from './Credit'
import type { Problem } from './preview-source'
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

export function StatusBar({ problems, save, agent }: {
  problems?: readonly Problem[]
  save?: SaveState
  agent?: AgentStatus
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
          <span className="status-count" role="status" data-severity={errors ? 'error' : 'warning'} title={problems.map(p => p.message).join('\n')}>
            <span className="status-dot" aria-hidden="true" />
            {count === 1 ? '1 problem' : `${count} problems`}
          </span>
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
