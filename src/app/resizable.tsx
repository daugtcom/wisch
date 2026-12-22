import { Group, Panel, Separator, usePanelRef, type Layout } from 'react-resizable-panels'
import { useEffect, useRef, type ReactNode } from 'react'

const STORAGE_PREFIX = 'wisch:layout:'

function readLayout(id: string, panels: readonly string[]): Layout | undefined {
  if (typeof window === 'undefined') return undefined
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + id)
    if (!raw) return undefined
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
    const entries = parsed as Record<string, unknown>
    if (Object.keys(entries).length !== panels.length) return undefined
    for (const panel of panels) {
      const value = entries[panel]
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined
    }
    return entries as Layout
  } catch {
    return undefined
  }
}

function saveLayout(id: string, layout: Layout) {
  try {
    window.localStorage.setItem(STORAGE_PREFIX + id, JSON.stringify(layout))
  } catch {
    // Private windows and full storage still get a working resize for this session.
  }
}

/** A pane group that remembers the sizes the user chose per browser. */
export function PaneGroup({ id, panels, orientation, className, children }: {
  id: string
  panels: readonly string[]
  orientation: 'horizontal' | 'vertical'
  className?: string
  children: ReactNode
}) {
  const defaultLayout = readLayout(id, panels)
  return (
    <Group
      id={id}
      orientation={orientation}
      className={className}
      defaultLayout={defaultLayout}
      // Only sizes the user picked are kept; automatic fitting stays automatic.
      onLayoutChanged={(layout, meta) => { if (meta.isUserInteraction) saveLayout(id, layout) }}
      resizeTargetMinimumSize={{ fine: 10, coarse: 24 }}
    >
      {children}
    </Group>
  )
}

export { Panel, usePanelRef }

/**
 * Sizes a panel to its content (up to `max` of the group) until the user
 * resizes the group themselves; from then on their size wins.
 */
export function useFitPanel(groupId: string, panels: readonly string[], max: number, enabled = true) {
  const panel = usePanelRef()
  const content = useRef<HTMLDivElement>(null)
  const panelKey = panels.join('\n')
  useEffect(() => {
    if (!enabled) return
    const ids = panelKey.split('\n')
    const element = content.current
    const group = element?.closest<HTMLElement>('[data-group]')
    if (!element || !group || typeof ResizeObserver === 'undefined') return
    let frame = 0
    const fit = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (readLayout(groupId, ids)) return observer.disconnect()
        const wanted = Math.ceil(element.getBoundingClientRect().height)
        const limit = Math.floor(group.getBoundingClientRect().height * max)
        if (wanted > 0 && limit > 0) panel.current?.resize(`${Math.min(wanted, limit)}px`)
      })
    }
    const observer = new ResizeObserver(fit)
    observer.observe(element)
    observer.observe(group)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [groupId, panelKey, max, panel, enabled])
  return { panel, content }
}

/** The draggable edge between two panels. Arrow keys resize it from the keyboard. */
export function PaneHandle({ label }: { label: string }) {
  return <Separator className="pane-handle" aria-label={label} />
}
