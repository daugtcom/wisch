import type {
  StorageProvider,
  StorageEntry,
  StorageEvent,
  StorageResult,
  Unsubscribe,
  VersionTag,
} from '../storage/provider'
import { readText } from '../storage/provider'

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
  /** Any parse errors found in workspace files, such as invalid `wisch.json`. */
  readonly diagnostics: readonly WorkspaceDiagnostic[]
  /** Returns the entry for `name` of `kind`, or an error diagnostic with a suggestion if similar. */
  resolve(kind: WorkspaceKind, name: string): WorkspaceEntry | WorkspaceDiagnostic
  /** Subscribes to index updates; called after the index changes from a watch event. */
  onChange(listener: (index: WorkspaceIndex) => void): Unsubscribe
  /** Stops watching the provider; the index no longer updates. */
  dispose(): void
}

/** Settings stored in `wisch.json`: workspace defaults. */
export interface WorkspaceSettings {
  profile?: string
  theme?: string
  layout?: string
  locale?: string
}

/** The parsed state of `wisch.json`, if it exists. */
export interface WorkspaceSettingsFile {
  kind: 'workspace-settings'
  path: string
  settings: WorkspaceSettings | null
  diagnostic?: WorkspaceDiagnostic
}

/**
 * Builds an index over a workspace by listing and classifying every file.
 * Subscribes to `provider.watch` and updates the index incrementally.
 *
 * Missing `wisch.json` is valid; the index never writes it.
 * Invalid JSON in `wisch.json` produces a diagnostic, not a throw.
 */
export async function createWorkspaceIndex(
  provider: StorageProvider,
): Promise<WorkspaceIndex> {
  let files: WorkspaceFile[] = []
  let settings: WorkspaceSettingsFile | null = null
  let diagnostics: WorkspaceDiagnostic[] = []
  const changeListeners = new Set<(index: WorkspaceIndex) => void>()

  const index: WorkspaceIndex = {
    get files() { return files },
    get diagnostics() { return diagnostics },
    resolve,
    onChange(listener) {
      changeListeners.add(listener)
      return () => { changeListeners.delete(listener) }
    },
    dispose() {
      if (stopWatch) { stopWatch(); stopWatch = undefined }
      changeListeners.clear()
    },
  }

  let stopWatch: Unsubscribe | undefined

  async function rebuild() {
    const result = await provider.list()
    if (!result.ok) return
    const entries = result.value
    files = classifyAll(entries)
    settings = await readSettings()
    diagnostics = settings?.diagnostic ? [settings.diagnostic] : []
    for (const listener of changeListeners) listener(index)
  }

  async function readSettings(): Promise<WorkspaceSettingsFile | null> {
    const entry = files.find(f => f.kind === 'workspace-settings')
    if (!entry) return null
    const result = await readText(provider, 'wisch.json')
    if (!result.ok) {
      return { kind: 'workspace-settings', path: 'wisch.json', settings: null }
    }
    try {
      const parsed = JSON.parse(result.value.text) as WorkspaceSettings
      return { kind: 'workspace-settings', path: 'wisch.json', settings: parsed }
    } catch (err) {
      return {
        kind: 'workspace-settings',
        path: 'wisch.json',
        settings: null,
        diagnostic: {
          severity: 'error',
          code: 'invalid-workspace-settings',
          message: `wisch.json is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
        },
      }
    }
  }

  function resolve(
    kind: WorkspaceKind,
    name: string,
  ): WorkspaceEntry | WorkspaceDiagnostic {
    const entry = files.find(
      f => f.kind === kind && (f as { id: string }).id === name,
    )
    if (entry) return entry as WorkspaceEntry
    const suggestion = closestName(files, kind, name)
    const message = `No ${kind} named '${name}' in this workspace.`
    return suggestion
      ? { severity: 'error', code: `missing-${kind}`, message, suggestion }
      : { severity: 'error', code: `missing-${kind}`, message }
  }

  function classifyAll(entries: StorageEntry[]): WorkspaceFile[] {
    const result: WorkspaceFile[] = []
    for (const entry of entries) {
      if (entry.kind !== 'file') continue
      const classified = classifyFile(entry.path)
      if (classified) result.push(classified)
    }
    return result.sort((a, b) => a.path.localeCompare(b.path))
  }

  await rebuild()

  const watchResult = await provider.watch(async event => {
    if (!event.ok) return
    await rebuild()
  })
  if (watchResult.ok) stopWatch = watchResult.value

  return index
}

/** Classifies one workspace-relative file path. Returns null for files that should not appear. */
export function classifyFile(path: string): WorkspaceFile | null {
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
  let bestIsPrefix = false
  for (const candidate of names) {
    const distance = levenshtein(name, candidate)
    const isPrefix =
      candidate.toLowerCase().startsWith(name.toLowerCase()) ||
      name.toLowerCase().startsWith(candidate.toLowerCase())
    if (!isPrefix && distance > 3) continue
    // Prefer prefix matches; among them, prefer the shortest candidate.
    const score = isPrefix ? -1 : distance
    if (score < bestScore || (score === bestScore && isPrefix && !bestIsPrefix)) {
      best = candidate
      bestScore = score
      bestIsPrefix = isPrefix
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
