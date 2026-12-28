/**
 * Outside changes and conflicts for one open document, backed by the
 * wisch-core `DocumentTracker`. The core holds the state machine and decides
 * every write; this file watches the provider, reads the files the core asks
 * for and runs its planned writes with the provider's version checks.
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
  let state = core.createDocumentTracker(documentPath, initial)

  let disposed = false
  let freed = false
  let cachedBaseVersionTag: VersionTag | null = null
  let cachedSavedSource: string | null = null
  let cachedDirty = false
  let unsubscribeWatch: Unsubscribe | undefined
  let editRevision = 0
  let latestEdit: string | undefined
  const handlers = new Set<(event: TrackEvent) => void>()

  // State changes run one at a time, so a slow read cannot interleave with a
  // save and leave the tracker on a stale base.
  let queue: Promise<void> = Promise.resolve()
  function exclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task, task)
    queue = run.then(() => undefined, () => undefined)
    return run
  }

  function emit(event: TrackEvent) {
    if (disposed) return
    for (const handler of handlers) handler(event)
  }

  function restore(snapshot: DocumentTrackerState, snapshotRevision: number) {
    const edited = editRevision !== snapshotRevision
    state.free()
    state = snapshot
    // Keep typing that happened while the provider write was in flight.
    if (edited && latestEdit !== undefined) state.edit(latestEdit)
  }

  /** Frees the WASM state and keeps its last readable values for after dispose. */
  function freeState() {
    if (freed) return
    freed = true
    cachedBaseVersionTag = state.baseVersionTag()
    cachedSavedSource = state.savedSource()
    cachedDirty = state.isDirty()
    state.free()
  }

  /** A transaction around one planned operation: the snapshot can be restored or freed. */
  function transaction() {
    const snapshot = state.duplicate()
    const revision = editRevision
    let owned = true
    return {
      snapshot,
      restore() {
        if (!owned) return
        owned = false
        restore(snapshot, revision)
      },
      discard() {
        if (!owned) return
        owned = false
        snapshot.free()
      },
    }
  }

  async function applyEvents(events: StorageEvent[]) {
    if (disposed || events.length === 0) return
    let files: TrackerFiles = {}
    for (let attempt = 0; attempt < 16; attempt++) {
      let step = state.apply(events, files)
      while ('need' in step) {
        files[step.need] = await readTrackerFile(provider, step.need)
        if (disposed) return
        step = state.apply(events, files)
      }
      for (const event of step.result) emit(event)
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
    return exclusive(async () => {
      const currentPath = state.path()
      let files: TrackerFiles = seedFiles(currentPath, state.baseVersionTag())
      for (let attempt = 0; attempt < 8; attempt++) {
        const tx = transaction()
        let failedAction: CoreAction | undefined
        try {
          let step = state.save(newSource, files)
          while ('need' in step) {
            files[step.need] = await readTrackerFile(provider, step.need)
            step = state.save(newSource, files)
          }
          const result = step.result
          // A failed plan has no actions to run; only a planned save writes.
          if (result.kind === 'conflict') {
            tx.discard()
            const conflict = {
              externalSource: result.externalSource,
              externalVersionTag: result.externalVersionTag,
            }
            emit({ type: 'conflict', ...conflict })
            return { ok: false, conflict }
          }
          if (result.kind === 'error') {
            tx.restore()
            throw new Error(`Unexpected storage error: ${result.error.code ?? result.error.message ?? 'unknown'}`)
          }
          const executed = await execute(provider, step.actions, (action, error) => {
            failedAction = action
            return error
          })
          if (executed.ok) {
            const versionTag = tagFromRef(result.versionTag, executed.tags)
            state.confirmTag(versionTag)
            tx.discard()
            return { ok: true, versionTag }
          }
          // The provider rejected a write our supplied state said would
          // succeed: the file changed between the read and the write.
          tx.restore()
          const failure = executed.error
          if (failedAction?.kind === 'write' && failure.code === 'conflict') {
            files = { [failedAction.path]: await readTrackerFile(provider, failedAction.path) }
            continue
          }
          throw new Error(`Unexpected storage error: ${errorCode(failure)}`)
        } catch (error) {
          tx.restore()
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
    return exclusive(async () => {
      const mine = mineSource ?? null
      const currentPath = state.path()
      // keep-mine writes with the external tag the user saw; seed the plan
      // with the file as it is now, so a changed file fails the check.
      let files: TrackerFiles = choice === 'keep-mine'
        ? { [currentPath]: await readTrackerFile(provider, currentPath) }
        : {}
      const maxAttempts = choice === 'keep-copy' ? 1002 : 4
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const tx = transaction()
        let failedAction: CoreAction | undefined
        try {
          let step = state.resolveConflict(choice, mine, files)
          while ('need' in step) {
            files[step.need] = await readTrackerFile(provider, step.need)
            step = state.resolveConflict(choice, mine, files)
          }
          const result = step.result
          if (result.kind === 'error') {
            tx.discard()
            return { ok: false, error: result.message }
          }
          const executed = await execute(provider, step.actions, (action, error) => {
            failedAction = action
            return error
          })
          if (executed.ok) {
            tx.discard()
            const versionTag = result.versionTag
              ? tagFromRef(result.versionTag, executed.tags)
              : ''
            if (choice === 'keep-mine' && result.versionTag) state.confirmTag(versionTag)
            return { ok: true, source: result.source, versionTag }
          }
          tx.restore()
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
          tx.restore()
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

  const tracker: DocumentTracker = {
    get baseVersionTag() {
      return freed ? cachedBaseVersionTag : state.baseVersionTag()
    },
    get savedSource() {
      return freed ? cachedSavedSource : state.savedSource()
    },
    get dirty() {
      return freed ? cachedDirty : state.isDirty()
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
      handlers.clear()
      // Free the WASM state only after queued operations finish; later reads
      // use the cached values and never touch the freed state.
      void exclusive(async () => {
        freeState()
      })
    },
    edit(source) {
      if (freed) return
      latestEdit = source
      editRevision += 1
      state.edit(source)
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
