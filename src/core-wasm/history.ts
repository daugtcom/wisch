/**
 * History reads, writes, restore and pruning. wisch-core finds the folder,
 * validates the index and manifest and plans every write; this file reads
 * the files it asks for and runs the planned writes through the provider.
 */
import {
  normalizePath,
  readText,
  type StorageError,
  type StorageProvider,
  type StorageResult,
} from '../storage/provider'
import {
  currentCore,
  loadCore,
  type Awaitable,
  type Core,
  type CoreAction,
  type HistoryFiles,
  type HistoryStep,
  type HistoryWriteFiles,
  type VersionRef,
  type WriteStep,
} from './index'
import { clean, execute, plan } from './write'

export type {
  CoreAction,
  HistoryFile,
  HistoryFiles,
  HistoryStep,
  HistoryWriteFiles,
  VersionRef,
  WriteStep,
} from './index'

/** Every history folder and metadata file lives below this workspace-relative path. */
export const HISTORY_ROOT = '.wisch/history'

/** Maps current document paths to their history folder ids. */
export const HISTORY_INDEX_PATH = `${HISTORY_ROOT}/index.json`

export type HistoryEntryKind =
  | 'created'
  | 'agent-edit'
  | 'export'
  | 'idle'
  | 'named'
  | 'sent'

export const AUTOMATIC_HISTORY_KINDS: readonly HistoryEntryKind[] = [
  'created',
  'agent-edit',
  'export',
  'idle',
]

/** Kinds that are always recorded and never removed by retention. */
export const KEPT_HISTORY_KINDS: readonly HistoryEntryKind[] = ['named', 'sent']

/** One snapshot of a document's exact source. */
export interface HistoryEntry {
  id: string
  /** ISO 8601 timestamp in UTC. */
  createdAt: string
  kind: HistoryEntryKind
  /** User-chosen name for a `named` entry, or note metadata. */
  name?: string
  /** Note for a `sent` entry, for example "Sent to Stadt Wien". */
  note?: string
  /** File name inside the document's history folder. */
  file: string
}

export interface RecordEntryOptions {
  kind: HistoryEntryKind
  name?: string
  note?: string
  now?: Date
}

/** The options passed to wisch-core: the timestamp as an ISO string. */
export interface RecordJson {
  kind: HistoryEntryKind
  name?: string
  note?: string
  now: string
}

export interface PruneResult {
  kept: HistoryEntry[]
  removed: HistoryEntry[]
}

export interface Restored {
  source: string
  entry: HistoryEntry
}

export type RestoreError =
  | StorageError
  | { code: 'stale'; path: string; currentVersionTag: string | null }
  | { code: 'invalid-input'; message: string }
  | { code: 'invalid-source'; message: string }
  | { code: 'not-found'; message: string }

export type RestoreResult =
  | { ok: true; value: Restored }
  | { ok: false; error: RestoreError }

export type StorageOutcome<T> = StorageResult<T> | { corrupt: string }

export type RestoreOutcome = RestoreResult | { corrupt: string }

export type TemplateOutcome =
  | { ok: true; value: { tag: VersionRef } }
  | { ok: false; error: StorageError }
  | { corrupt: string }

export interface FieldChange {
  path: string
  kind: 'added' | 'removed' | 'changed'
  before?: unknown
  after?: unknown
}

export interface TextChange {
  kind: 'equal' | 'added' | 'removed'
  value: string
}

export interface CompareResult {
  fields: FieldChange[]
  text: TextChange[]
  fieldsUnavailable?: boolean
}

/** Runs `step`, reading one history file after another until it is done. */
async function read<T>(
  provider: StorageProvider,
  step: (core: Core, files: HistoryFiles) => Awaitable<HistoryStep<T>>,
): Promise<StorageResult<T>> {
  const core = await loadCore()
  const files: HistoryFiles = {}
  for (;;) {
    const next = await step(core, files)
    if ('value' in next) return { ok: true, value: next.value }
    if ('error' in next) return { ok: false, error: next.error }
    // An index or manifest that is not what Wisch writes.
    if ('corrupt' in next) throw new Error(next.corrupt)
    const file = await readText(provider, next.need)
    if (file.ok) files[next.need] = file.value.text
    else if (file.error.code === 'not-found') files[next.need] = null
    else return file
  }
}

/** Lists a document's history entries, newest first. */
export function listEntries(provider: StorageProvider, documentPath: string): Promise<StorageResult<HistoryEntry[]>> {
  return read(provider, (core, files) => core.historyEntries(documentPath, files))
}

/** Reads the exact source stored in one history entry. */
export async function readEntry(
  provider: StorageProvider,
  documentPath: string,
  entryId: string,
): Promise<StorageResult<string>> {
  const path = await read(provider, (core, files) => core.historyEntryPath(documentPath, entryId, files))
  if (!path.ok) return path
  // Read here, not in the core, which would drop a byte order mark.
  const result = await readText(provider, path.value)
  return result.ok ? { ok: true, value: result.value.text } : result
}

/**
 * Compare two full sources. Changed frontmatter fields come first, then a
 * word-level diff of the bodies.
 */
export async function compareSources(before: string, after: string, filename: string): Promise<CompareResult> {
  return await currentCore().compareSources(before, after, filename)
}

/**
 * Compare history entry `fromEntryId` with another entry, or with
 * `currentSource` when `toEntryId` is `'current'`.
 */
export async function compareEntries(
  provider: StorageProvider,
  documentPath: string,
  fromEntryId: string,
  toEntryId: string | 'current',
  currentSource?: string,
): Promise<CompareResult> {
  async function source(id: string) {
    const result = await readEntry(provider, documentPath, id)
    if (!result.ok) throw new Error(`Failed to read entry ${id}: ${result.error.code}`)
    return result.value
  }
  const before = await source(fromEntryId)
  if (toEntryId !== 'current') return await compareSources(before, await source(toEntryId), documentPath)
  if (currentSource === undefined) throw new Error('currentSource is required when toEntryId is "current"')
  return await compareSources(before, currentSource, documentPath)
}

/** Whether an entry is a saved version: `named`, or a legacy `sent` entry. */
export function isVersionEntry(entry: Pick<HistoryEntry, 'kind'>): boolean {
  return entry.kind === 'named' || entry.kind === 'sent'
}

/** The newest saved version, for "Since last version", or null. */
export async function latestVersionEntry(provider: StorageProvider, documentPath: string): Promise<HistoryEntry | null> {
  const result = await listEntries(provider, documentPath)
  return result.ok ? result.value.find(isVersionEntry) ?? null : null
}

/** The next simple version name: v1, v2, ... Highest existing vN and the count both count. */
export function nextVersionName(entries: readonly HistoryEntry[]): string {
  const versions = entries.filter(isVersionEntry)
  let highest = 0
  for (const version of versions) {
    const match = /^[vV](\d+)$/.exec(version.name?.trim() ?? '')
    if (match) highest = Math.max(highest, Number(match[1]))
  }
  return `v${Math.max(highest, versions.length) + 1}`
}

function compactValue(value: unknown): string {
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

/**
 * The generated Markdown changelog of a document's saved versions, oldest
 * first. Mirrors `wisch-core`'s `changelog_markdown`: changes come from the
 * diff between consecutive saved versions, notes are the user's own.
 */
export async function changelogMarkdown(
  provider: StorageProvider,
  documentPath: string,
  entries: readonly HistoryEntry[],
): Promise<string> {
  const versions = entries.filter(isVersionEntry).slice().reverse()
  let out = `# Changelog: ${documentPath}\n`
  if (versions.length === 0) return `${out}\nNo versions saved yet.\n`
  for (const [index, entry] of versions.entries()) {
    const date = entry.createdAt.slice(0, 10)
    const name = entry.name?.trim() || `Version ${index + 1}`
    out += `\n## ${name} (${date})\n\n`
    const note = entry.note?.trim()
    if (note) out += `Note: ${note}\n\n`
    if (index === 0) {
      out += 'Initial version.\n'
      continue
    }
    const compared = await compareEntries(provider, documentPath, versions[index - 1].id, entry.id)
    let wrote = false
    if (compared.fieldsUnavailable) {
      out += 'Frontmatter could not be compared.\n'
      wrote = true
    }
    for (const field of compared.fields) {
      if (field.kind === 'added') out += `- \`${field.path}\` added: ${compactValue(field.after)}\n`
      else if (field.kind === 'removed') out += `- \`${field.path}\` removed: ${compactValue(field.before)}\n`
      else out += `- \`${field.path}\`: ${compactValue(field.before)} -> ${compactValue(field.after)}\n`
      wrote = true
    }
    let added = 0
    let removed = 0
    for (const change of compared.text) {
      const words = change.value.split(/\s+/).filter(Boolean).length
      if (change.kind === 'added') added += words
      else if (change.kind === 'removed') removed += words
    }
    if (added > 0 || removed > 0) {
      out += `- Text: +${added} / -${removed} words\n`
      wrote = true
    }
    if (!wrote) out += 'No changes.\n'
  }
  return out
}

/** Records one snapshot of a document's exact source. */
export async function recordEntry(
  provider: StorageProvider,
  documentPath: string,
  source: string,
  options: RecordEntryOptions,
): Promise<StorageResult<HistoryEntry | null>> {
  const record: RecordJson = {
    kind: options.kind,
    ...(options.name !== undefined ? { name: options.name } : {}),
    ...(options.note !== undefined ? { note: options.note } : {}),
    now: (options.now ?? new Date()).toISOString(),
  }
  const planned = await plan<StorageOutcome<HistoryEntry | null>>(provider, (core, files) =>
    core.recordEntry(documentPath, source, record, files))
  if (!planned.ok) return planned
  const result = clean<StorageResult<HistoryEntry | null>>(planned.result)
  if (!result.ok) return result
  const executed = await execute(provider, planned.actions, (_action, error) => error)
  if (!executed.ok) return executed
  return result
}

/** Moves a document's history mapping to its new path. */
export async function renameDocumentHistory(
  provider: StorageProvider,
  from: string,
  to: string,
): Promise<StorageResult<boolean>> {
  const planned = await plan<StorageOutcome<boolean>>(provider, (core, files) =>
    core.renameDocumentHistory(from, to, files))
  if (!planned.ok) return planned
  const result = clean<StorageResult<boolean>>(planned.result)
  if (!result.ok) return result
  const executed = await execute(provider, planned.actions, (_action, error) => error)
  if (!executed.ok) return executed
  return result
}

/** Removes automatic entries that retention drops at `now`. */
export async function pruneEntries(
  provider: StorageProvider,
  documentPath: string,
  now: Date | number = new Date(),
): Promise<StorageResult<PruneResult>> {
  const iso = new Date(now).toISOString()
  const planned = await plan<StorageOutcome<PruneResult>>(provider, (core, files) =>
    core.pruneEntries(documentPath, iso, files))
  if (!planned.ok) return planned
  const result = clean<StorageResult<PruneResult>>(planned.result)
  if (!result.ok) return result
  const executed = await execute(provider, planned.actions, (_action, error) => error)
  if (!executed.ok) return executed
  return result
}

export interface RestoreOptions {
  currentVersionTag?: string
  now?: Date
}

function restoreFailure(documentPath: string) {
  const normalized = normalizePath(documentPath)
  const document = normalized.ok ? normalized.value : documentPath
  return (action: CoreAction, error: StorageError): RestoreError => {
    // A conflict writing the document itself means it changed after it was read.
    if (action.kind === 'write' && action.path === document && error.code === 'conflict') {
      return { code: 'stale', path: document, currentVersionTag: error.actualVersionTag }
    }
    return error
  }
}

async function runRestore(
  provider: StorageProvider,
  documentPath: string,
  step: (core: Core, files: HistoryWriteFiles) => Awaitable<WriteStep<RestoreOutcome>>,
): Promise<RestoreResult> {
  const planned = await plan<RestoreOutcome>(provider, step)
  if (!planned.ok) return planned
  const result = clean<RestoreResult>(planned.result)
  if (!result.ok) return result
  const executed = await execute(provider, planned.actions, restoreFailure(documentPath))
  if (!executed.ok) return executed
  return result
}

/** Restore the whole document from a history entry, recording a new named entry. */
export function restoreEntry(
  provider: StorageProvider,
  documentPath: string,
  entryId: string,
  options: RestoreOptions = {},
): Promise<RestoreResult> {
  const expected = options.currentVersionTag ?? null
  const now = (options.now ?? new Date()).toISOString()
  return runRestore(provider, documentPath, (core, files) =>
    core.restoreEntry(documentPath, entryId, expected, now, files))
}

/** Restore one field (a dotted path) from an entry's frontmatter. */
export function restoreField(
  provider: StorageProvider,
  documentPath: string,
  entryId: string,
  fieldPath: string,
  options: RestoreOptions = {},
): Promise<RestoreResult> {
  const expected = options.currentVersionTag ?? null
  const now = (options.now ?? new Date()).toISOString()
  return runRestore(provider, documentPath, (core, files) =>
    core.restoreField(documentPath, entryId, fieldPath, expected, now, files))
}

/** Restore selected word-level text changes from the compare view. */
export function restoreTextChanges(
  provider: StorageProvider,
  documentPath: string,
  entryId: string,
  selectedChangeIndexes: number[],
  options: RestoreOptions = {},
): Promise<RestoreResult> {
  const expected = options.currentVersionTag ?? null
  const now = (options.now ?? new Date()).toISOString()
  return runRestore(provider, documentPath, (core, files) =>
    core.restoreTextChanges(documentPath, entryId, selectedChangeIndexes, expected, now, files))
}
