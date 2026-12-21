import { describe, expect, it, beforeEach, vi } from 'vitest'
import { trackDocument } from './track'
import type { TrackEvent } from './track'
import { MemoryWorkspace } from '../storage/memory'
import { readText } from '../storage/provider'

async function eventOf(events: TrackEvent[]): Promise<TrackEvent> {
  await vi.waitFor(() => {
    expect(events).toHaveLength(1)
  })
  return events[0]
}

describe('trackDocument', () => {
  let workspace: MemoryWorkspace
  let provider: ReturnType<MemoryWorkspace['open']>
  let tracker: Awaited<ReturnType<typeof trackDocument>>

  beforeEach(async () => {
    workspace = new MemoryWorkspace({ 'x.md': 'mine' })
    provider = workspace.open()
    tracker = await trackDocument(provider, 'x.md')
  })

  it('emits reloaded when an outside change happens with no unsaved edits', async () => {
    const events: TrackEvent[] = []
    tracker.onExternalChange(event => events.push(event))

    await workspace.outside.write('x.md', new TextEncoder().encode('theirs'))

    const event = await eventOf(events)
    expect(event.type).toBe('reloaded')
    if (event.type === 'reloaded') {
      expect(event.source).toBe('theirs')
      expect(typeof event.versionTag).toBe('string')
    }
    // The external state was adopted as the new base.
    expect(tracker.savedSource).toBe('theirs')
  })

  it('ignores an outside rewrite that keeps the saved content', async () => {
    const events: TrackEvent[] = []
    tracker.onExternalChange(event => events.push(event))

    await workspace.outside.write('x.md', new TextEncoder().encode('mine'))
    // Let the watch event be processed; an identical rewrite is not a reload.
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(events).toEqual([])
    expect(tracker.savedSource).toBe('mine')

    // A later real edit still conflicts against the newest tag.
    tracker.edit('mine edited')
    const result = await tracker.save('mine edited')
    expect(result.ok).toBe(true)
  })

  it('emits conflict when an outside change happens with unsaved edits and never overwrites', async () => {
    const events: TrackEvent[] = []
    tracker.onExternalChange(event => events.push(event))

    tracker.edit('mine edited')
    await workspace.outside.write('x.md', new TextEncoder().encode('theirs'))

    const event = await eventOf(events)
    expect(event.type).toBe('conflict')
    if (event.type === 'conflict') {
      expect(event.externalSource).toBe('theirs')
      expect(typeof event.externalVersionTag).toBe('string')
    }
    // The file keeps the external content: both versions kept, nothing overwritten.
    const current = await readText(provider, 'x.md')
    expect(current.ok ? current.value.text : '').toBe('theirs')
  })

  it('save with a stale tag reports a conflict and leaves the file unchanged', async () => {
    const events: TrackEvent[] = []
    tracker.onExternalChange(event => events.push(event))

    tracker.edit('mine edited')
    await workspace.outside.write('x.md', new TextEncoder().encode('theirs'))

    // Wait for the conflict event from the watch.
    await vi.waitFor(() => {
      expect(events.length).toBeGreaterThan(0)
    })

    const result = await tracker.save('mine edited')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.conflict.externalSource).toBe('theirs')
    }
    const current = await readText(provider, 'x.md')
    expect(current.ok ? current.value.text : '').toBe('theirs')
  })

  it('an external delete while dirty is a conflict and keep-mine recreates the file', async () => {
    const events: TrackEvent[] = []
    tracker.onExternalChange(event => events.push(event))

    tracker.edit('mine edited')
    await workspace.outside.remove('x.md')
    const event = await eventOf(events)
    expect(event).toEqual({ type: 'conflict', externalSource: null, externalVersionTag: null })

    const resolved = await tracker.resolveConflict('keep-mine', 'mine edited')
    expect(resolved.ok).toBe(true)
    const current = await readText(provider, 'x.md')
    expect(current.ok ? current.value.text : '').toBe('mine edited')
  })

  it('resolveConflict keep-mine overwrites with the external tag', async () => {
    const events: TrackEvent[] = []
    tracker.onExternalChange(event => events.push(event))

    tracker.edit('mine edited')
    await workspace.outside.write('x.md', new TextEncoder().encode('theirs'))
    await vi.waitFor(() => {
      expect(events.length).toBeGreaterThan(0)
    })

    const resolved = await tracker.resolveConflict('keep-mine', 'mine edited')
    expect(resolved.ok).toBe(true)
    if (resolved.ok) {
      expect(resolved.source).toBe('mine edited')
    }
    const current = await readText(provider, 'x.md')
    expect(current.ok ? current.value.text : '').toBe('mine edited')
  })

  it('resolveConflict keep-theirs adopts the external source as the new base', async () => {
    const events: TrackEvent[] = []
    tracker.onExternalChange(event => events.push(event))

    tracker.edit('mine edited')
    await workspace.outside.write('x.md', new TextEncoder().encode('theirs'))
    await vi.waitFor(() => {
      expect(events.length).toBeGreaterThan(0)
    })

    const resolved = await tracker.resolveConflict('keep-theirs')
    expect(resolved.ok).toBe(true)
    if (resolved.ok) {
      expect(resolved.source).toBe('theirs')
    }
    const current = await readText(provider, 'x.md')
    expect(current.ok ? current.value.text : '').toBe('theirs')
    expect(tracker.savedSource).toBe('theirs')
  })

  it('resolveConflict keep-copy writes mine as x (Wisch).md and adopts the external source', async () => {
    const events: TrackEvent[] = []
    tracker.onExternalChange(event => events.push(event))

    tracker.edit('mine edited')
    await workspace.outside.write('x.md', new TextEncoder().encode('theirs'))
    await vi.waitFor(() => {
      expect(events.length).toBeGreaterThan(0)
    })

    const resolved = await tracker.resolveConflict('keep-copy', 'mine edited')
    expect(resolved.ok).toBe(true)
    if (resolved.ok) {
      expect(resolved.source).toBe('theirs')
    }
    const copy = await readText(provider, 'x (Wisch).md')
    expect(copy.ok ? copy.value.text : '').toBe('mine edited')
    const current = await readText(provider, 'x.md')
    expect(current.ok ? current.value.text : '').toBe('theirs')
  })

  it('keep-copy second copy gets (Wisch 2)', async () => {
    const events: TrackEvent[] = []
    tracker.onExternalChange(event => events.push(event))

    tracker.edit('mine edited')
    await workspace.outside.write('x.md', new TextEncoder().encode('theirs'))
    await vi.waitFor(() => {
      expect(events.length).toBeGreaterThan(0)
    })

    // Pre-create the first copy so the second one gets (Wisch 2).
    await workspace.outside.write('x (Wisch).md', new TextEncoder().encode('existing'))
    const resolved = await tracker.resolveConflict('keep-copy', 'mine edited')
    expect(resolved.ok).toBe(true)
    const copy = await readText(provider, 'x (Wisch 2).md')
    expect(copy.ok ? copy.value.text : '').toBe('mine edited')
  })
})
