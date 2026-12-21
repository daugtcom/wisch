import { Popover } from '@base-ui/react/popover'
import { useEffect, useId, useRef } from 'react'
import { ErrorIcon, WarningIcon } from './icons'
import {
  groupProblems,
  problemLocation,
  problemSourceLabel,
  problemSummary,
  type Problem,
} from './problems'

/**
 * The problems list: a popover anchored to a status-bar count or the
 * "Fix N problems" button. Choosing a problem closes the list and jumps to it;
 * Escape closes it and returns focus to the trigger.
 */
export function ProblemsPopover({ open, problems, onSelect, side, align }: {
  open: boolean
  problems: readonly Problem[]
  onSelect: (problem: Problem) => void
  side: 'top' | 'bottom'
  align: 'start' | 'end'
}) {
  const id = useId()
  const selecting = useRef(false)
  const groups = groupProblems(problems)

  // Each opening starts fresh, so Escape returns focus even after an earlier jump.
  useEffect(() => {
    if (open) selecting.current = false
  }, [open])

  return (
    <Popover.Portal>
      <Popover.Positioner className="positioner" side={side} align={align} sideOffset={8}>
        <Popover.Popup
          className="problems-popover"
          aria-label="Problems"
          // Choosing a problem moves focus to its source or field; Escape returns it to the trigger.
          finalFocus={() => !selecting.current}
        >
          <div className="problems-head">
            <Popover.Title className="pane-title problems-title">Problems</Popover.Title>
            <span className="problems-summary">{problemSummary(problems)}</span>
          </div>
          <div className="problems-body">
            {groups.map(group => {
              const headingId = `${id}-${group.severity}`
              return (
                <section
                  key={group.severity}
                  className="problems-group"
                  data-severity={group.severity}
                  aria-labelledby={headingId}
                >
                  <h3 className="problems-group-label" id={headingId}>{group.label}</h3>
                  <ul className="problems-list">
                    {group.problems.map((problem, index) => (
                      <li key={`${problem.code ?? 'problem'}-${problem.line ?? ''}-${problem.field ?? ''}-${problem.file ?? ''}-${index}`}>
                        <button
                          className="problem-item"
                          type="button"
                          data-severity={problem.severity}
                          data-source={problem.source}
                          data-code={problem.code}
                          onClick={() => {
                            selecting.current = true
                            onSelect(problem)
                          }}
                        >
                          <span className="problem-icon" aria-hidden="true">
                            {problem.severity === 'error' ? <ErrorIcon /> : <WarningIcon />}
                          </span>
                          <span className="problem-text">
                            <span className="problem-message">{problem.message}</span>
                            <span className="problem-meta">
                              <span className="problem-source">{problemSourceLabel(problem)}</span>
                              <span className="problem-sep" aria-hidden="true">·</span>
                              <span className="problem-location">{problemLocation(problem)}</span>
                            </span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )
            })}
          </div>
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  )
}
