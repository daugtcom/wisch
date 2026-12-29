/**
 * Outside changes and conflicts for one open document, backed by the
 * wisch-core `DocumentTracker`. The core holds the state machine and decides
 * every write; this file watches the provider, reads the files the core asks
 * for and runs its planned writes with the provider's version checks.
 *
 * The backend may be synchronous WASM or an HTTP handle. All state-machine
 * calls are awaited; the public getters stay synchronous by mirroring the
 * tracker's base tag, saved source and dirty flag locally after each awaited
 * operation (and optimistically on `edit`).
 */
import {
  normalizePath,
  readText,
  type StorageError,
  type StorageEvent,
  type StorageProvider,
  type Unsubscribe,
  type VersionTag,
} from '../storage/provider'
import {
  loadCore,
  type ConflictChoice,
  type CoreAction,
  type DocumentTrackerState,
  type TrackerFile,
  type TrackerFiles,
} from './index'
import { execute, tagFromRef } from './write'

export type { ConflictChoice, TrackerFile, TrackerFiles } from './index'

/** Events a document tracker emits to its `onExternalChange` handler. */
export type TrackEvent =
  | { type: 'reloaded'; source: string; versionTag: VersionTag | null }
  | { type: 'conflict'; externalSource: string | null; externalVersionTag: VersionTag | null }

export type SaveResult =
  | { ok: true; versionTag: VersionTag }
  | { ok: false; conflict: { externalSource: string | null; externalVersionTag: VersionTag | null } }

export type ResolveResult =
  | { ok: true; source: string; versionTag: VersionTag }
  | { ok: false; error: string }

export interface DocumentTracker {
  /** The version tag of the last state Wisch saved against (null when unknown). */
  readonly baseVersionTag: VersionTag | null
  /** The source that `baseVersionTag` corresponds to (null when unknown). */
  readonly savedSource: string | null
  /** Whether unsaved local edits exist. */
  readonly dirty: boolean
  /** Register a handler for external change events; returns an unsubscribe. */
  onExternalChange(handler: (event: TrackEvent) => void): () => void
  /** Stops watching the provider. No further external-change events fire. */
  dispose(): void
  /** Records the current local source (the editor text). */
  edit(source: string): void
  save(newSource: string): Promise<SaveResult>
  resolveConflict(choice: ConflictChoice, mineSource?: string): Promise<ResolveResult>
}

async function readTrackerFile(provider: StorageProvider, path: string): Promise<TrackerFile | null> {
  const result = await readText(provider, path)
  if (!result.ok) return null
  return { text: result.value.text, tag: result.value.versionTag }
}

function errorCode(error: StorageError): string {
  return error.code
}

/**
 * Builds a state machine for one open document over `provider`. Reads the
 * document once to establish the base version tag and saved source, then
 * subscribes to the provider's watch.
 */
export async function trackDocument(
  provider: StorageProvider,
  path: string,
): Promise<DocumentTracker> {
  const normalized = normalizePath(path)
  if (!normalized.ok) throw new Error(`Invalid document path: ${path}`)
  const documentPath = normalized.value

  const core = await loadCore()
  const initial = await readTrackerFile(provider, documentPath)
  let state = await core.createDocumentTracker(documentPath, initial)

  let disposed = false
  let unsubscribeWatch: Unsubscribe | undefined
  let editRevision = 0
  /** The last revision sent to the backend as `state.edit`. */
  let syncedRevision = 0
  let latestEdit: string | undefined
  const handlers = new Set<(event: TrackEvent) => void>()

  // Mirrors of the backend state, so the public getters stay synchronous.
  let mirrorPath = documentPath
  let mirrorBase: VersionTag | null = null
  let mirrorSaved: string | null = null
  let mirrorDirty = false

  async function syncMirror() {
    const nextPath = await state.path()
    const nextBase = await state.baseVersionTag()
    const nextSaved = await state.savedSource()
    const nextDirty = await state.isDirty()
    mirrorPath = nextPath
    mirrorBase = nextBase
    mirrorSaved = nextSaved
    // An edit may arrive while the async backend reads the mirror. It has not
    // reached the backend yet, so keep the optimistic dirty value from the
    // newest editor text instead of the backend's older flag.
    mirrorDirty = latestEdit !== undefined && syncedRevision !== editRevision
      ? latestEdit !== nextSaved
      : nextDirty
  }
  await syncMirror()

  // State changes run one at a time, so a slow read cannot interleave with a
  // save and leave the tracker on a stale base.
  let queue: Promise<void> = Promise.resolve()
  function exclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task, task)
    queue = run.then(() => undefined, () => undefined)
    return run
  }

  /**
   * Sends the newest editor text when an edit has not reached the backend yet.
   * Marks only the revision that was actually sent, and repeats when a newer
   * edit arrived while the backend call was in flight.
   */
  async function flushEdit() {
    while (syncedRevision !== editRevision) {
      if (latestEdit === undefined) return
      const revision = editRevision
      const source = latestEdit
      await state.edit(source)
      if (revision > syncedRevision) syncedRevision = revision
    }
  }

  function emit(event: TrackEvent) {
    if (disposed) return
    for (const handler of handlers) handler(event)
  }

  async function restore(snapshot: DocumentTrackerState, snapshotRevision: number) {
    const previous = state
    state = snapshot
    // The snapshot holds the editor text as of `snapshotRevision`; newer
    // edits are replayed on top after the swap.
    syncedRevision = snapshotRevision
    await previous.free()
    await flushEdit()
    await syncMirror()
  }

  /** A transaction around one planned operation: the snapshot can be restored or freed. */
  async function transaction() {
    // The snapshot must include the newest editor text before it is copied.
    await flushEdit()
    const revision = editRevision
    const snapshot = await state.duplicate()
    let owned = true
    return {
      revision,
      snapshot,
      async restore() {
        if (!owned) return
        owned = false
        await restore(snapshot, revision)
      },
      async discard() {
        if (!owned) return
        owned = false
        await snapshot.free()
      },
    }
  }

  async function applyEvents(events: StorageEvent[]) {
    if (disposed || events.length === 0) return
    const files: TrackerFiles = {}
    for (let attempt = 0; attempt < 16; attempt++) {
      await flushEdit()
      let revisionBefore = editRevision
      let step = await state.apply(events, files)
      while ('need' in step) {
        files[step.need] = await readTrackerFile(provider, step.need)
        if (disposed) return
        await flushEdit()
        revisionBefore = editRevision
        step = await state.apply(events, files)
      }
      let result = step.result
      let revision = revisionBefore
      for (;;) {
        if (editRevision !== revision) {
          // Typing raced the apply call: the backend reported a reload without
          // seeing the newest text. Keep the text and report a conflict instead.
          await flushEdit()
          result = result.map(event => event.type === 'reloaded'
            ? {
                type: 'conflict' as const,
                externalSource: event.versionTag === null ? null : event.source,
                externalVersionTag: event.versionTag,
              }
            : event)
          revision = editRevision
        }
        await syncMirror()
        // Do not emit a reload if an edit arrived while syncing the mirror:
        // the editor would replace the text the user just typed.
        if (editRevision === revision) break
      }
      for (const event of result) emit(event)
      return
    }
    throw new Error('The document tracker did not finish reading.')
  }

  let pendingEvents: StorageEvent[] = []
  let scheduled = false
  function schedulePending() {
    if (scheduled || disposed) return
    scheduled = true
    void exclusive(async () => {
      scheduled = false
      if (disposed) {
        pendingEvents = []
        return
      }
      const events = pendingEvents
      pendingEvents = []
      if (events.length > 0) await applyEvents(events)
    })
  }

  async function save(newSource: string): Promise<SaveResult> {
    if (disposed) return { ok: false, conflict: { externalSource: null, externalVersionTag: null } }
    // Edits that arrive after this call (while queued, planning, syncing or
    // writing) are not part of `newSource` and must be replayed after success.
    const revisionAtCall = editRevision
    return exclusive(async () => {
      const currentPath = mirrorPath
      let files: TrackerFiles = seedFiles(currentPath, mirrorBase)
      for (let attempt = 0; attempt < 8; attempt++) {
        const tx = await transaction()
        let failedAction: CoreAction | undefined
        try {
          let step = await state.save(newSource, files)
          while ('need' in step) {
            files[step.need] = await readTrackerFile(provider, step.need)
            await flushEdit()
            step = await state.save(newSource, files)
          }
          const result = step.result
          // A failed plan has no actions to run; only a planned save writes.
          if (result.kind === 'conflict') {
            await tx.discard()
            await flushEdit()
            await syncMirror()
            const conflict = {
              externalSource: result.externalSource,
              externalVersionTag: result.externalVersionTag,
            }
            emit({ type: 'conflict', ...conflict })
            return { ok: false, conflict }
          }
          if (result.kind === 'error') {
            await tx.restore()
            throw new Error(`Unexpected storage error: ${result.error.code ?? result.error.message ?? 'unknown'}`)
          }
          const executed = await execute(provider, step.actions, (action, error) => {
            failedAction = action
            return error
          })
          if (executed.ok) {
            const versionTag = tagFromRef(result.versionTag, executed.tags)
            await state.confirmTag(versionTag)
            await tx.discard()
            // The backend adopted `newSource` at the call's revision; replay
            // any newer typing on top before reporting the save as done.
            syncedRevision = revisionAtCall
            await flushEdit()
            await syncMirror()
            return { ok: true, versionTag }
          }
          // The provider rejected a write our supplied state said would
          // succeed: the file changed between the read and the write.
          await tx.restore()
          const failure = executed.error
          if (failedAction?.kind === 'write' && failure.code === 'conflict') {
            files = { [failedAction.path]: await readTrackerFile(provider, failedAction.path) }
            continue
          }
          throw new Error(`Unexpected storage error: ${errorCode(failure)}`)
        } catch (error) {
          await tx.restore()
          throw error
        }
      }
      throw new Error('The document changed repeatedly while saving.')
    })
  }

  async function resolveConflict(
    choice: ConflictChoice,
    mineSource?: string,
  ): Promise<ResolveResult> {
    if (disposed) return { ok: false, error: 'The document is no longer open.' }
    const revisionAtCall = editRevision
    return exclusive(async () => {
      const mine = mineSource ?? null
      const currentPath = mirrorPath
      // keep-mine writes with the external tag the user saw; seed the plan
      // with the file as it is now, so a changed file fails the check.
      let files: TrackerFiles = choice === 'keep-mine'
        ? { [currentPath]: await readTrackerFile(provider, currentPath) }
        : {}
      const maxAttempts = choice === 'keep-copy' ? 1002 : 4
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const tx = await transaction()
        let failedAction: CoreAction | undefined
        try {
          let step = await state.resolveConflict(choice, mine, files)
          while ('need' in step) {
            files[step.need] = await readTrackerFile(provider, step.need)
            await flushEdit()
            step = await state.resolveConflict(choice, mine, files)
          }
          const result = step.result
          // A failed plan has no actions to run; only a resolved plan writes.
          if (result.kind === 'error') {
            await tx.discard()
            await flushEdit()
            await syncMirror()
            return { ok: false, error: result.message }
          }
          const executed = await execute(provider, step.actions, (action, error) => {
            failedAction = action
            return error
          })
          if (executed.ok) {
            await tx.discard()
            const versionTag = result.versionTag
              ? tagFromRef(result.versionTag, executed.tags)
              : ''
            if (choice === 'keep-mine' && result.versionTag) await state.confirmTag(versionTag)
            // The resolved state replaces the backend's local text; replay
            // edits that arrived after this call started.
            syncedRevision = revisionAtCall
            await flushEdit()
            await syncMirror()
            return { ok: true, source: result.source, versionTag }
          }
          await tx.restore()
          const failure = executed.error
          if (choice === 'keep-copy') {
            // A copy candidate exists but was not in the supplied state;
            // supply it so the core picks the next free `(Wisch 2)` name.
            if (failedAction?.kind === 'write' && failure.code === 'conflict') {
              files = {
                ...files,
                [failedAction.path]: { text: '', tag: failure.actualVersionTag ?? '' },
              }
              continue
            }
            return { ok: false, error: 'Could not save a copy of the document.' }
          }
          return { ok: false, error: 'The file changed again while resolving.' }
        } catch (error) {
          await tx.restore()
          throw error
        }
      }
      return {
        ok: false,
        error: choice === 'keep-copy'
          ? 'Could not save a copy of the document.'
          : 'The file changed again while resolving.',
      }
    })
  }

  let handleReleased = false
  const tracker: DocumentTracker = {
    get baseVersionTag() {
      return mirrorBase
    },
    get savedSource() {
      return mirrorSaved
    },
    get dirty() {
      return mirrorDirty
    },
    onExternalChange(handler) {
      handlers.add(handler)
      return () => {
        handlers.delete(handler)
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      unsubscribeWatch?.()
      unsubscribeWatch = undefined
      pendingEvents = []
      // Release the backend handle (WASM memory or an HTTP server handle)
      // after any operation already queued.
      void exclusive(async () => {
        if (handleReleased) return
        handleReleased = true
        await state.free()
      }).catch(() => undefined)
    },
    edit(source) {
      if (disposed) return
      latestEdit = source
      editRevision += 1
      mirrorDirty = source !== mirrorSaved
    },
    save,
    resolveConflict,
  }

  const watchResult = await provider.watch(event => {
    if (!event.ok) return
    pendingEvents.push(event.value)
    schedulePending()
  })
  if (watchResult.ok) unsubscribeWatch = watchResult.value

  return tracker
}

/** The state a write is expected to see: absent for a new file, the base tag otherwise. */
function seedFiles(path: string, base: VersionTag | null): TrackerFiles {
  return base === null ? { [path]: null } : { [path]: { text: '', tag: base } }
}
