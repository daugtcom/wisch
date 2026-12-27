/**
 * History reads: list and compare. wisch-core finds the folder, validates
 * the index and manifest and compares; this file reads what it asks for.
 * Writing history is in `src/core/history`.
 */
import { readText, type StorageProvider, type StorageResult } from '../core/storage/provider'
import type { HistoryEntry } from '../core/history/types'
import { currentCore, loadCore, type Core, type HistoryFiles, type HistoryStep } from './index'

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
  step: (core: Core, files: HistoryFiles) => HistoryStep<T>,
): Promise<StorageResult<T>> {
  const core = await loadCore()
  const files: HistoryFiles = {}
  for (;;) {
    const next = step(core, files)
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
export function compareSources(before: string, after: string, filename: string): CompareResult {
  return currentCore().compareSources(before, after, filename)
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
  if (toEntryId !== 'current') return compareSources(before, await source(toEntryId), documentPath)
  if (currentSource === undefined) throw new Error('currentSource is required when toEntryId is "current"')
  return compareSources(before, currentSource, documentPath)
}

/** The newest `sent` entry, for "Since sent", or null. */
export async function latestSentEntry(provider: StorageProvider, documentPath: string): Promise<HistoryEntry | null> {
  const result = await listEntries(provider, documentPath)
  return result.ok ? result.value.find(entry => entry.kind === 'sent') ?? null : null
}
