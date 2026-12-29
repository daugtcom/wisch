/**
 * The live index of one workspace. wisch-core classifies, sorts, parses
 * `wisch.json` and resolves names; this file reads and watches the provider.
 */
import { readText, type StorageEvent, type StorageProvider, type Unsubscribe } from '../storage/provider'
import { currentCore, loadCore, type Awaitable, type PaperFormat } from './index'

/**
 * A file in a workspace, classified by the workspace index.
 *
 * - `wisch.json` → workspace settings
 * - `profiles/<id>.json` → profile `id`
 * - `themes/<id>/theme.json` → theme `id` (other files in that folder are theme assets)
 * - `layouts/<id>.typ` → layout `id`
 * - `templates/<path>.md` → template, id = path inside templates/ without .md
 * - any other `*.md` → document, identified by its path
 * - everything under a dot-folder or `node_modules/` → ignored
 * - everything else → asset
 */
export type WorkspaceFile =
  | { kind: 'workspace-settings'; path: string }
  | { kind: 'profile'; id: string; path: string }
  | { kind: 'theme'; id: string; path: string }
  | { kind: 'layout'; id: string; path: string }
  | { kind: 'template'; id: string; path: string }
  | { kind: 'document'; path: string }
  | { kind: 'asset'; path: string }
  | { kind: 'ignored'; path: string }

export type WorkspaceEntry = Exclude<WorkspaceFile, { kind: 'ignored' }>

/** A non-throwing signal that something in the workspace is wrong. */
export interface WorkspaceDiagnostic {
  severity: 'error'
  code: string
  message: string
  suggestion?: string
}

export type WorkspaceKind = 'profile' | 'theme' | 'layout' | 'template'

/** Settings stored in `wisch.json`: workspace defaults. */
export interface WorkspaceSettings {
  profile?: string | null
  theme?: string
  layout?: string
  locale?: string
  paper?: PaperFormat
}

/** The live, incrementally-updated index of one workspace. */
export interface WorkspaceIndex {
  /** Every file the provider lists, classified. */
  readonly files: readonly WorkspaceFile[]
  /** Every non-ignored directory the provider lists, sorted. */
  readonly directories: readonly string[]
  /** Reloads the file and directory list, for example after creating an empty folder. */
  refresh(): Promise<void>
  /** Parsed `wisch.json`, or null when it is missing or invalid. */
  readonly settings: WorkspaceSettings | null
  /** Any parse errors found in workspace files, such as invalid `wisch.json`. */
  readonly diagnostics: readonly WorkspaceDiagnostic[]
  /** Returns the entry for `name` of `kind`, or an error diagnostic with a suggestion if similar. */
  resolve(kind: WorkspaceKind, name: string): Awaitable<WorkspaceEntry | WorkspaceDiagnostic>
  /** Subscribes to index updates; called after the index changes from a watch event. */
  onChange(listener: (index: WorkspaceIndex, changedPath: string) => void): Unsubscribe
  /** Stops watching the provider; the index no longer updates. */
  dispose(): void
}

/** Classifies one workspace-relative file path. */
export function classifyFile(path: string): Awaitable<WorkspaceFile> {
  return currentCore().classifyFile(path)
}

/**
 * Builds an index over a workspace by listing every file, then applies
 * provider watch events incrementally.
 *
 * Missing `wisch.json` is valid; the index never writes it.
 * Invalid `wisch.json` produces a diagnostic, not a throw.
 */
export async function createWorkspaceIndex(provider: StorageProvider): Promise<WorkspaceIndex> {
  const state = await (await loadCore()).createWorkspaceIndexState()
  let snapshot = await state.snapshot()
  let disposed = false
  let stopWatch: Unsubscribe | undefined
  const changeListeners = new Set<(index: WorkspaceIndex, changedPath: string) => void>()

  // Updates run one at a time so a slow read can't overwrite a newer state.
  let queue: Promise<void> = Promise.resolve()
  const enqueue = (task: () => Promise<void>) => {
    queue = queue.then(task, task)
    return queue
  }

  const index: WorkspaceIndex = {
    get files() { return snapshot.files },
    get directories() { return snapshot.directories },
    get settings() { return snapshot.settings },
    get diagnostics() { return snapshot.diagnostics },
    resolve: (kind, name) => state.resolve(kind, name),
    refresh() {
      return enqueue(async () => {
        if (disposed) return
        await loadAll()
        notify('')
      })
    },
    onChange(listener) {
      changeListeners.add(listener)
      return () => { changeListeners.delete(listener) }
    },
    dispose() {
      if (disposed) return
      disposed = true
      stopWatch?.()
      stopWatch = undefined
      changeListeners.clear()
      // The WASM state is left to the garbage collector; an HTTP handle is
      // dropped after queued work, so `resolve` can still finish on an index
      // that stopped updating.
      void enqueue(async () => { await state.dispose?.() })
    },
  }

  function notify(path: string) {
    if (disposed) return
    for (const listener of changeListeners) listener(index, path)
  }

  // A missing file is not asked for: over HTTP that logs an error.
  async function readSettings(present: boolean) {
    const result = present ? await readText(provider, 'wisch.json') : undefined
    await state.setSettings(result?.ok ? result.value.text : null)
  }

  async function loadAll() {
    const result = await provider.list()
    if (!result.ok) return
    await state.load(result.value)
    await readSettings(result.value.some(entry => entry.kind === 'file' && entry.path === 'wisch.json'))
    snapshot = await state.snapshot()
  }

  // Events that arrive while an update runs are applied together: each one
  // applied alone would copy the whole file list out of the core again.
  let pending: StorageEvent[] = []
  async function applyPending() {
    const events = pending
    pending = []
    if (disposed || events.length === 0) return
    if (await state.apply(events)) {
      await readSettings(events.filter(event => event.path === 'wisch.json').at(-1)?.type !== 'deleted')
    }
    snapshot = await state.snapshot()
    for (const path of new Set(events.map(event => event.path))) notify(path)
  }

  // Subscribe before the first listing so no change slips through the gap;
  // events queue behind the listing and are idempotent against it.
  const watchResult = await provider.watch(event => {
    if (!event.ok) return
    pending.push(event.value)
    if (pending.length === 1) void enqueue(applyPending)
  })
  if (watchResult.ok) stopWatch = watchResult.value
  await enqueue(loadAll)

  return index
}
