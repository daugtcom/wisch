import type { StorageEvent, StorageProvider, Unsubscribe } from '../storage/provider'
import { readText } from '../storage/provider'
import { loadCore, type PaperFormat } from '../../core-wasm'

/**
 * A file in a workspace, classified by the workspace index.
 *
 * The index classifies every file returned by `provider.list()`:
 * - `wisch.json` → workspace settings
 * - `profiles/<id>.json` → profile `id`
 * - `themes/<id>/theme.json` → theme `id` (other files in that folder are theme assets)
 * - `layouts/<id>.typ` → layout `id`
 * - `templates/<path>.md` to template, id = path inside templates/ without .md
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

export type WorkspaceEntry =
  | { kind: 'workspace-settings'; path: string }
  | { kind: 'profile'; id: string; path: string }
  | { kind: 'theme'; id: string; path: string }
  | { kind: 'layout'; id: string; path: string }
  | { kind: 'template'; id: string; path: string }
  | { kind: 'document'; path: string }
  | { kind: 'asset'; path: string }

/** A non-throwing signal that something in the workspace is wrong. */
export interface WorkspaceDiagnostic {
  severity: 'error'
  code: string
  message: string
  suggestion?: string
}

export type WorkspaceKind = 'profile' | 'theme' | 'layout' | 'template'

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
  resolve(kind: WorkspaceKind, name: string): WorkspaceEntry | WorkspaceDiagnostic
  /** Subscribes to index updates; called after the index changes from a watch event. */
  onChange(listener: (index: WorkspaceIndex, changedPath: string) => void): Unsubscribe
  /** Stops watching the provider; the index no longer updates. */
  dispose(): void
}

/** Settings stored in `wisch.json`: workspace defaults. */
export interface WorkspaceSettings {
  profile?: string | null
  theme?: string
  layout?: string
  locale?: string
  paper?: PaperFormat
}

/**
 * Builds an index over a workspace by listing and classifying every file,
 * then applies provider watch events incrementally.
 *
 * Missing `wisch.json` is valid; the index never writes it.
 * Invalid `wisch.json` produces a diagnostic, not a throw.
 */
export async function createWorkspaceIndex(
  provider: StorageProvider,
): Promise<WorkspaceIndex> {
  const byPath = new Map<string, WorkspaceFile>()
  let sorted: WorkspaceFile[] = []
  let directories: string[] = []
  let settings: WorkspaceSettings | null = null
  let diagnostics: WorkspaceDiagnostic[] = []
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
    get files() { return sorted },
    get directories() { return directories },
    get settings() { return settings },
    get diagnostics() { return diagnostics },
    resolve,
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
      disposed = true
      stopWatch?.()
      stopWatch = undefined
      changeListeners.clear()
    },
  }

  function commit() {
    sorted = [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path))
  }

  function notify(path: string) {
    if (disposed) return
    for (const listener of changeListeners) listener(index, path)
  }

  async function loadAll() {
    const result = await provider.list()
    if (!result.ok) return
    byPath.clear()
    const dirs: string[] = []
    for (const entry of result.value) {
      if (entry.kind === 'file') byPath.set(entry.path, classifyFile(entry.path))
      else if (!entry.path.split('/').some(segment => segment.startsWith('.') || segment === 'node_modules')) dirs.push(entry.path)
    }
    directories = dirs.sort((a, b) => a.localeCompare(b))
    commit()
    await readSettings()
  }

  async function apply(event: StorageEvent) {
    if (disposed) return
    if (event.type === 'deleted') byPath.delete(event.path)
    else byPath.set(event.path, classifyFile(event.path))
    commit()
    if (event.path === 'wisch.json') await readSettings()
    notify(event.path)
  }

  async function readSettings() {
    settings = null
    diagnostics = []
    if (!byPath.has('wisch.json')) return
    const result = await readText(provider, 'wisch.json')
    if (!result.ok) return
    let parsed: unknown
    try {
      parsed = JSON.parse(result.value.text)
    } catch (err) {
      diagnostics = [settingsError(`wisch.json is not valid JSON: ${err instanceof Error ? err.message : String(err)}`)]
      return
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      diagnostics = [settingsError('wisch.json must contain a JSON object.')]
      return
    }
    const parsedObj = parsed as Record<string, unknown>
    const next: WorkspaceSettings = {}

    // profile: string | null
    if ('profile' in parsedObj) {
      const v = parsedObj.profile
      if (v === null || typeof v === 'string') {
        next.profile = v
      } else {
        diagnostics = [settingsError('The profile setting must be a string or null.')]
      }
    }

    // theme: string
    if ('theme' in parsedObj) {
      const v = parsedObj.theme
      if (typeof v === 'string' && v.length > 0) {
        next.theme = v
      } else {
        diagnostics = [settingsError('The theme setting must be a string.')]
      }
    }

    // layout: string
    if ('layout' in parsedObj) {
      const v = parsedObj.layout
      if (typeof v === 'string' && v.length > 0) {
        next.layout = v
      } else {
        diagnostics = [settingsError('The layout setting must be a string.')]
      }
    }

    // paper: 'a4' | 'letter'
    if ('paper' in parsedObj) {
      const v = parsedObj.paper
      // The start screen indexes too, possibly before the core is there. It
      // does without the paper size if the core cannot be loaded.
      const core = await loadCore().catch(() => undefined)
      if (core?.isPaperFormat(v)) {
        next.paper = v
      } else if (core) {
        diagnostics = [settingsError("The paper setting must be 'a4' or 'letter'.")]
      }
    }

    // locale: string (valid BCP47)
    if ('locale' in parsedObj) {
      const v = parsedObj.locale
      if (typeof v === 'string' && v.length > 0) {
        try {
          Intl.getCanonicalLocales(v)
          next.locale = v
        } catch {
          diagnostics = [settingsError('The locale is not a valid BCP 47 language tag.')]
        }
      } else {
        diagnostics = [settingsError('The locale setting must be a string.')]
      }
    }

    settings = next
  }

  function resolve(
    kind: WorkspaceKind,
    name: string,
  ): WorkspaceEntry | WorkspaceDiagnostic {
    const entry = sorted.find(f => f.kind === kind && 'id' in f && f.id === name)
    if (entry) return entry as WorkspaceEntry
    const suggestion = closestName(sorted, kind, name)
    const message = `No ${kind} named '${name}' in this workspace.`
    return suggestion
      ? { severity: 'error', code: `missing-${kind}`, message, suggestion }
      : { severity: 'error', code: `missing-${kind}`, message }
  }

  // Subscribe before the first listing so no change slips through the gap;
  // events queue behind the listing and are idempotent against it.
  const watchResult = await provider.watch(event => {
    if (event.ok) void enqueue(() => apply(event.value))
  })
  if (watchResult.ok) stopWatch = watchResult.value
  await enqueue(loadAll)

  return index
}

function settingsError(message: string): WorkspaceDiagnostic {
  return { severity: 'error', code: 'invalid-workspace-settings', message }
}

/** Classifies one workspace-relative file path. */
export function classifyFile(path: string): WorkspaceFile {
  const segments = path.split('/')
  // Dot-folders and node_modules are ignored entirely.
  if (segments.some(s => s.startsWith('.') || s === 'node_modules')) {
    return { kind: 'ignored', path }
  }
  if (path === 'wisch.json') {
    return { kind: 'workspace-settings', path }
  }
  // profiles/<id>.json
  if (segments.length === 2 && segments[0] === 'profiles' && segments[1].endsWith('.json')) {
    return { kind: 'profile', id: segments[1].slice(0, -5), path }
  }
  // themes/<id>/theme.json
  if (
    segments.length === 3 &&
    segments[0] === 'themes' &&
    segments[2] === 'theme.json'
  ) {
    return { kind: 'theme', id: segments[1], path }
  }
  // layouts/<id>.typ
  if (
    segments.length === 2 &&
    segments[0] === 'layouts' &&
    segments[1].endsWith('.typ')
  ) {
    return { kind: 'layout', id: segments[1].slice(0, -4), path }
  }
  // templates/**/*.md
  if (
    segments[0] === 'templates' &&
    path.endsWith('.md') &&
    segments.length >= 2
  ) {
    return {
      kind: 'template',
      id: path.slice('templates/'.length, -'.md'.length),
      path,
    }
  }
  // any other *.md → document
  if (path.endsWith('.md')) {
    return { kind: 'document', path }
  }
  // everything else → asset
  return { kind: 'asset', path }
}

/** Returns the closest existing name of `kind` to `name`, or undefined if none is similar. */
function closestName(
  files: readonly WorkspaceFile[],
  kind: WorkspaceKind,
  name: string,
): string | undefined {
  const names = files
    .filter(f => f.kind === kind)
    .map(f => (f as { id: string }).id)
  let best: string | undefined
  let bestScore = Infinity
  for (const candidate of names) {
    const a = name.toLowerCase()
    const b = candidate.toLowerCase()
    const isPrefix = b.startsWith(a) || a.startsWith(b)
    const distance = levenshtein(a, b)
    if (!isPrefix && distance > 3) continue
    // Prefix matches beat edit distance; among prefix matches, the closest length wins.
    const score = isPrefix ? -1000 + Math.abs(b.length - a.length) : distance
    if (score < bestScore) {
      best = candidate
      bestScore = score
    }
  }
  return best
}

/** Levenshtein distance between two strings, ignoring case. */
function levenshtein(a: string, b: string): number {
  const s = a.toLowerCase()
  const t = b.toLowerCase()
  const m = s.length
  const n = t.length
  if (m === 0) return n
  if (n === 0) return m
  let prev = Array.from({ length: m + 1 }, (_, i) => i)
  for (let i = 1; i <= n; i++) {
    const curr = [i]
    for (let j = 1; j <= m; j++) {
      if (s[j - 1] === t[i - 1]) {
        curr[j] = prev[j - 1]
      } else {
        curr[j] = Math.min(
          prev[j - 1] + 1, // substitution
          prev[j] + 1, // deletion
          curr[j - 1] + 1, // insertion
        )
      }
    }
    prev = curr
  }
  return prev[m]
}
