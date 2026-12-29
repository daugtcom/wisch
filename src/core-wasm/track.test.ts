import { describe, expect, it, beforeEach, vi } from 'vitest'
import { trackDocument } from './track'
import type { TrackEvent } from './track'
import { currentCore, type DocumentTrackerState } from './index'
import { MemoryWorkspace } from '../storage/memory'
import { readText, type StorageProvider, type StorageResult, type VersionTag } from '../storage/provider'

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

  it('keeps a markdown byte order mark through open, save and conflict', async () => {
    const bomWorkspace = new MemoryWorkspace({ 'bom.md': '\uFEFF# Title\n' })
    const bomProvider = bomWorkspace.open()
    const bomTracker = await trackDocument(bomProvider, 'bom.md')
    try {
      expect(bomTracker.savedSource).toBe('\uFEFF# Title\n')
      bomTracker.edit('\uFEFF# Title\nMine\n')
      expect(await bomTracker.save('\uFEFF# Title\nMine\n')).toMatchObject({ ok: true })
      const saved = await readText(bomProvider, 'bom.md')
      expect(saved.ok ? saved.value.text : '').toBe('\uFEFF# Title\nMine\n')
    } finally {
      bomTracker.dispose()
    }
  })

  it('saving a new document does not overwrite a file created outside', async () => {
    const fresh = new MemoryWorkspace()
    const base = fresh.open()
    // No watch events, so the outside file appears between open and save.
    const freshProvider: StorageProvider = {
      ...base,
      watch: async () => ({ ok: true, value: () => {} }),
    }
    const freshTracker = await trackDocument(freshProvider, 'new.md')
    try {
      await fresh.outside.write('new.md', new TextEncoder().encode('theirs'))
      const result = await freshTracker.save('mine')
      expect(result).toMatchObject({ ok: false, conflict: { externalSource: 'theirs' } })
      const current = await readText(base, 'new.md')
      expect(current.ok ? current.value.text : '').toBe('theirs')
    } finally {
      freshTracker.dispose()
    }
  })
})

/**
 * Wraps a tracker state so every call is async like the HTTP backend. `hooks`
 * can replace methods per underlying state, including duplicated snapshots.
 */
function asyncTrackerState(
  state: DocumentTrackerState,
  hooks: (inner: DocumentTrackerState) => Partial<DocumentTrackerState> = () => ({}),
): DocumentTrackerState {
  return {
    path: async () => state.path(),
    baseVersionTag: async () => state.baseVersionTag(),
    savedSource: async () => state.savedSource(),
    isDirty: async () => state.isDirty(),
    edit: async source => state.edit(source),
    confirmTag: async tag => state.confirmTag(tag),
    duplicate: async () => asyncTrackerState(await state.duplicate(), hooks),
    free: async () => state.free(),
    apply: async (events, files) => state.apply(events, files),
    save: async (source, files) => state.save(source, files),
    resolveConflict: async (choice, mine, files) => state.resolveConflict(choice, mine, files),
    ...hooks(state),
  }
}

/** Wraps a provider's writes, running `before` ahead of each real write. */
function raceWrites(
  provider: StorageProvider,
  before: (path: string) => Promise<void>,
): StorageProvider {
  return {
    ...provider,
    async write(path, bytes, expected): Promise<StorageResult<VersionTag>> {
      await before(path)
      return provider.write(path, bytes, expected)
    },
  }
}

describe('trackDocument write races', () => {
  it('an outside write between planning and the provider write becomes a conflict', async () => {
    const workspace = new MemoryWorkspace({ 'x.md': 'mine' })
    const base = workspace.open()
    let raced = false
    const provider = raceWrites(base, async path => {
      if (raced) return
      raced = true
      await workspace.outside.write(path, new TextEncoder().encode('theirs'))
    })
    const tracker = await trackDocument(provider, 'x.md')
    const events: TrackEvent[] = []
    tracker.onExternalChange(event => events.push(event))
    try {
      tracker.edit('mine edited')
      const result = await tracker.save('mine edited')
      expect(raced).toBe(true)
      expect(result).toMatchObject({ ok: false, conflict: { externalSource: 'theirs' } })
      expect(events).toContainEqual(expect.objectContaining({ type: 'conflict', externalSource: 'theirs' }))
      const current = await readText(base, 'x.md')
      expect(current.ok ? current.value.text : '').toBe('theirs')
      expect(tracker.dirty).toBe(true)
    } finally {
      tracker.dispose()
    }
  })

  it('an outside create before the first save of a new document is not overwritten', async () => {
    const workspace = new MemoryWorkspace()
    const base = workspace.open()
    let raced = false
    const provider = raceWrites(base, async path => {
      if (raced) return
      raced = true
      await workspace.outside.write(path, new TextEncoder().encode('theirs'))
    })
    const tracker = await trackDocument(provider, 'new.md')
    try {
      const result = await tracker.save('mine')
      expect(raced).toBe(true)
      expect(result).toMatchObject({ ok: false, conflict: { externalSource: 'theirs' } })
      const current = await readText(base, 'new.md')
      expect(current.ok ? current.value.text : '').toBe('theirs')
    } finally {
      tracker.dispose()
    }
  })

  it('keeps typing that arrived while a conflicting save was in flight', async () => {
    const workspace = new MemoryWorkspace({ 'x.md': 'mine' })
    const base = workspace.open()
    let entered!: () => void
    let release!: () => void
    const reachedWrite = new Promise<void>(resolve => { entered = resolve })
    const gate = new Promise<void>(resolve => { release = resolve })
    let raced = false
    const provider = raceWrites(base, async path => {
      if (raced) return
      raced = true
      entered()
      await gate
      await workspace.outside.write(path, new TextEncoder().encode('theirs'))
    })
    const tracker = await trackDocument(provider, 'x.md')
    const events: TrackEvent[] = []
    tracker.onExternalChange(event => events.push(event))
    try {
      const pending = tracker.save('first')
      await reachedWrite
      tracker.edit('second')
      release()
      const result = await pending
      expect(result).toMatchObject({ ok: false, conflict: { externalSource: 'theirs' } })
      expect(tracker.dirty).toBe(true)
      const resolved = await tracker.resolveConflict('keep-mine', 'second')
      expect(resolved).toMatchObject({ ok: true, source: 'second' })
      const current = await readText(base, 'x.md')
      expect(current.ok ? current.value.text : '').toBe('second')
    } finally {
      tracker.dispose()
    }
  })

  it('keep-mine fails when the file changes again before the overwrite', async () => {
    const workspace = new MemoryWorkspace({ 'x.md': 'mine' })
    const base = workspace.open()
    let raced = false
    const provider = raceWrites(base, async path => {
      if (raced) return
      raced = true
      await workspace.outside.write(path, new TextEncoder().encode('newer'))
    })
    const tracker = await trackDocument(provider, 'x.md')
    const events: TrackEvent[] = []
    tracker.onExternalChange(event => events.push(event))
    try {
      tracker.edit('mine edited')
      await workspace.outside.write('x.md', new TextEncoder().encode('theirs'))
      await vi.waitFor(() => expect(events.length).toBeGreaterThan(0))
      const resolved = await tracker.resolveConflict('keep-mine', 'mine edited')
      expect(raced).toBe(true)
      expect(resolved).toEqual({ ok: false, error: 'The file changed again while resolving.' })
      const current = await readText(base, 'x.md')
      expect(current.ok ? current.value.text : '').toBe('newer')
    } finally {
      tracker.dispose()
    }
  })

  it('keep-copy retries when a copy name appears just before the write', async () => {
    const workspace = new MemoryWorkspace({ 'x.md': 'mine' })
    const base = workspace.open()
    let raced = false
    const provider = raceWrites(base, async path => {
      if (raced || path !== 'x (Wisch).md') return
      raced = true
      await workspace.outside.write(path, new TextEncoder().encode('existing'))
    })
    const tracker = await trackDocument(provider, 'x.md')
    const events: TrackEvent[] = []
    tracker.onExternalChange(event => events.push(event))
    try {
      tracker.edit('mine edited')
      await workspace.outside.write('x.md', new TextEncoder().encode('theirs'))
      await vi.waitFor(() => expect(events.length).toBeGreaterThan(0))
      const resolved = await tracker.resolveConflict('keep-copy', 'mine edited')
      expect(raced).toBe(true)
      expect(resolved).toMatchObject({ ok: true, source: 'theirs' })
      const copy = await readText(base, 'x (Wisch 2).md')
      expect(copy.ok ? copy.value.text : '').toBe('mine edited')
      const first = await readText(base, 'x (Wisch).md')
      expect(first.ok ? first.value.text : '').toBe('existing')
    } finally {
      tracker.dispose()
    }
  })

  it('throws on an unexpected storage write error and keeps the saved base', async () => {
    const workspace = new MemoryWorkspace({ 'x.md': 'mine' })
    const base = workspace.open()
    const provider: StorageProvider = {
      ...base,
      write: async () => ({ ok: false, error: { code: 'permission-lost' } }),
    }
    const tracker = await trackDocument(provider, 'x.md')
    try {
      const baseTag = tracker.baseVersionTag
      await expect(tracker.save('mine edited')).rejects.toThrow('Unexpected storage error: permission-lost')
      expect(tracker.baseVersionTag).toBe(baseTag)
      expect(tracker.savedSource).toBe('mine')
      expect(tracker.dirty).toBe(false)
    } finally {
      tracker.dispose()
    }
  })
})

describe('trackDocument async backend races', () => {
  it('keeps typing that arrives while a reload is syncing the mirror', async () => {
    const workspace = new MemoryWorkspace({ 'x.md': 'mine' })
    const base = workspace.open()
    const core = currentCore()
    const create = core.createDocumentTracker.bind(core)
    let armed = false
    let entered!: () => void
    let release!: () => void
    const reachedMirror = new Promise<void>(resolve => { entered = resolve })
    const gate = new Promise<void>(resolve => { release = resolve })
    const spy = vi.spyOn(core, 'createDocumentTracker').mockImplementation(async (path, file) => {
      const state = await create(path, file)
      return asyncTrackerState(state, inner => ({
        async apply(events, files) {
          const step = await inner.apply(events, files)
          if ('result' in step && step.result.some(event => event.type === 'reloaded')) armed = true
          return step
        },
        async path() {
          if (armed) {
            armed = false
            entered()
            await gate
          }
          return inner.path()
        },
      }))
    })
    const tracker = await trackDocument(base, 'x.md')
    const events: TrackEvent[] = []
    tracker.onExternalChange(event => events.push(event))
    try {
      await workspace.outside.write('x.md', new TextEncoder().encode('theirs'))
      await reachedMirror
      tracker.edit('typed during mirror sync')
      release()
      const event = await eventOf(events)
      expect(event).toMatchObject({ type: 'conflict', externalSource: 'theirs' })
      expect(tracker.savedSource).toBe('theirs')
      expect(tracker.dirty).toBe(true)
      const resolved = await tracker.resolveConflict('keep-mine', 'typed during mirror sync')
      expect(resolved).toMatchObject({ ok: true, source: 'typed during mirror sync' })
      const current = await readText(base, 'x.md')
      expect(current.ok ? current.value.text : '').toBe('typed during mirror sync')
    } finally {
      tracker.dispose()
      spy.mockRestore()
    }
  })

  it('replays an edit that arrives while a previous edit is still in flight', async () => {
    const workspace = new MemoryWorkspace({ 'x.md': 'mine' })
    const base = workspace.open()
    const core = currentCore()
    const create = core.createDocumentTracker.bind(core)
    let gated = false
    let entered!: () => void
    let release!: () => void
    const reachedEdit = new Promise<void>(resolve => { entered = resolve })
    const gate = new Promise<void>(resolve => { release = resolve })
    const edits: string[] = []
    const spy = vi.spyOn(core, 'createDocumentTracker').mockImplementation(async (path, file) => {
      const state = await create(path, file)
      return asyncTrackerState(state, inner => ({
        async edit(source) {
          if (source === 'first' && !gated) {
            gated = true
            entered()
            await gate
          }
          edits.push(source)
          await inner.edit(source)
        },
      }))
    })
    const tracker = await trackDocument(base, 'x.md')
    const events: TrackEvent[] = []
    tracker.onExternalChange(event => events.push(event))
    try {
      tracker.edit('first')
      const pending = tracker.save('first')
      await reachedEdit
      tracker.edit('second')
      release()
      expect(await pending).toMatchObject({ ok: true })
      expect(tracker.savedSource).toBe('first')
      expect(tracker.dirty).toBe(true)
      expect(edits.at(-1)).toBe('second')

      await workspace.outside.write('x.md', new TextEncoder().encode('theirs'))
      const event = await eventOf(events)
      expect(event).toMatchObject({ type: 'conflict', externalSource: 'theirs' })
      expect(tracker.dirty).toBe(true)
    } finally {
      tracker.dispose()
      spy.mockRestore()
    }
  })
})

describe('trackDocument dispose', () => {
  it('frees the wasm state once after an in-flight save finishes', async () => {
    const workspace = new MemoryWorkspace({ 'x.md': 'mine' })
    const base = workspace.open()
    let entered!: () => void
    let release!: () => void
    const reached = new Promise<void>(resolve => { entered = resolve })
    const gate = new Promise<void>(resolve => { release = resolve })
    let raced = false
    const provider: StorageProvider = {
      ...base,
      async write(path, bytes, expected) {
        if (!raced) {
          raced = true
          entered()
          await gate
        }
        return base.write(path, bytes, expected)
      },
    }
    const core = currentCore()
    const create = core.createDocumentTracker.bind(core)
    let freed = 0
    const spy = vi.spyOn(core, 'createDocumentTracker').mockImplementation(async (path, file) => {
      const state = await create(path, file)
      let wasFreed = false
      return {
        ...state,
        async free() {
          if (wasFreed) throw new Error('The tracker state was freed twice.')
          wasFreed = true
          freed += 1
          await state.free()
        },
      }
    })
    try {
      const tracker = await trackDocument(provider, 'x.md')
      tracker.edit('updated')
      const pending = tracker.save('updated')
      await reached
      tracker.dispose()
      expect(freed).toBe(0)
      release()
      await expect(pending).resolves.toMatchObject({ ok: true })
      await vi.waitFor(() => {
        expect(freed).toBe(1)
      })
      expect(() => tracker.baseVersionTag).not.toThrow()
      expect(tracker.baseVersionTag).toEqual(expect.any(String))
      expect(tracker.savedSource).toBe('updated')
      expect(tracker.dirty).toBe(false)
      expect(() => tracker.edit('ignored')).not.toThrow()
      expect(() => tracker.dispose()).not.toThrow()
      await expect(tracker.save('again')).resolves.toMatchObject({ ok: false })
      await expect(tracker.resolveConflict('keep-theirs')).resolves.toMatchObject({ ok: false })
      expect(freed).toBe(1)
    } finally {
      spy.mockRestore()
    }
  })
})
