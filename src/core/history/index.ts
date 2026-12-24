import {
  normalizePath,
  readText,
  writeText,
} from '../storage/provider'
import type {
  StorageError,
  StoragePath,
  StorageProvider,
  StorageResult,
  VersionTag,
} from '../storage/provider'
import { selectEntriesToKeep } from './retention'
import { HISTORY_INDEX_PATH, HISTORY_ROOT } from './types'
import type {
  HistoryEntry,
  HistoryEntryKind,
  PruneResult,
  RecordEntryOptions,
} from './types'

export * from './types'
export { selectEntriesToKeep, isoWeekKey, utcDayKey, KEEP_ALL_MS, KEEP_DAILY_UNTIL_MS } from './retention'

const ENTRY_KINDS = new Set<HistoryEntryKind>([
  'created',
  'agent-edit',
  'export',
  'idle',
  'named',
  'sent',
])

/** A safe single path segment: no separators and not `.` or `..`. */
const SAFE_SEGMENT = /^[A-Za-z0-9._-]+$/

function isSafeSegment(segment: string): boolean {
  return segment !== '.' && segment !== '..' && SAFE_SEGMENT.test(segment)
}

/** Kinds that are always recorded, even when the source matches the latest entry. */
const ALWAYS_RECORD = new Set<HistoryEntryKind>(['named', 'sent'])

type LoadedIndex = { map: Record<string, string>; versionTag: VersionTag | null }
type LoadedManifest = { entries: HistoryEntry[]; versionTag: VersionTag | null }

/**
 * Records one snapshot of a document's exact source.
 *
 * Returns `null` when an automatic entry is skipped because the source is
 * byte-identical to the latest entry. `named` and `sent` entries are always
 * recorded.
 */
export async function recordEntry(
  provider: StorageProvider,
  documentPath: string,
  source: string,
  options: RecordEntryOptions,
): Promise<StorageResult<HistoryEntry | null>> {
  const normalized = normalizePath(documentPath)
  if (!normalized.ok) return normalized
  const docPath = normalized.value

  const index = await loadIndex(provider)
  if (!index.ok) return index
  const existingFolder = index.value.map[docPath]
  const isNewMapping = existingFolder === undefined
  const folder = existingFolder ?? nextFolderId(docPath, index.value.map)

  const manifest = await loadManifest(provider, folder)
  if (!manifest.ok) return manifest
  const entries = manifest.value.entries

  const latest = newestFirst(entries)[0]
  if (latest && !ALWAYS_RECORD.has(options.kind)) {
    const latestFile = entryPath(folder, latest.file)
    const latestSource = await provider.read(latestFile)
    if (!latestSource.ok) {
      if (latestSource.error.code !== 'not-found') return latestSource
    } else if (bytesEqual(latestSource.value.bytes, new TextEncoder().encode(source))) {
      // An earlier record may have stopped before writing the index; link the
      // folder now so its entries are listed again.
      if (isNewMapping) {
        const indexWritten = await writeIndex(provider, { ...index.value.map, [docPath]: folder }, index.value.versionTag)
        if (!indexWritten.ok) return indexWritten
      }
      return { ok: true, value: null }
    }
  }

  const createdAt = (options.now ?? new Date()).toISOString()
  const id = nextEntryId(createdAt, options.kind, entries)
  const entry: HistoryEntry = {
    id,
    createdAt,
    kind: options.kind,
    ...(options.name !== undefined ? { name: options.name } : {}),
    ...(options.note !== undefined ? { note: options.note } : {}),
    file: `${id}.md`,
  }

  const written = await writeText(provider, entryPath(folder, entry.file), source, null)
  if (!written.ok) return written

  const nextEntries = [...entries, entry]
  const manifestWritten = await writeManifest(provider, folder, nextEntries, manifest.value.versionTag)
  if (!manifestWritten.ok) return manifestWritten

  if (isNewMapping) {
    const nextIndex = { ...index.value.map, [docPath]: folder }
    const indexWritten = await writeIndex(provider, nextIndex, index.value.versionTag)
    if (!indexWritten.ok) return indexWritten
  }

  return { ok: true, value: entry }
}

/** Lists a document's history entries, newest first. */
export async function listEntries(
  provider: StorageProvider,
  documentPath: string,
): Promise<StorageResult<HistoryEntry[]>> {
  const normalized = normalizePath(documentPath)
  if (!normalized.ok) return normalized

  const index = await loadIndex(provider)
  if (!index.ok) return index
  const folder = index.value.map[normalized.value]
  if (!folder) return { ok: true, value: [] }

  const manifest = await loadManifest(provider, folder)
  if (!manifest.ok) return manifest
  return { ok: true, value: newestFirst(manifest.value.entries) }
}

/** Reads the exact source stored in one history entry. */
export async function readEntry(
  provider: StorageProvider,
  documentPath: string,
  entryId: string,
): Promise<StorageResult<string>> {
  const normalized = normalizePath(documentPath)
  if (!normalized.ok) return normalized
  const docPath = normalized.value

  const index = await loadIndex(provider)
  if (!index.ok) return index
  const folder = index.value.map[docPath]
  if (!folder) return notFound(docPath)

  const manifest = await loadManifest(provider, folder)
  if (!manifest.ok) return manifest
  const entry = manifest.value.entries.find(candidate => candidate.id === entryId)
  if (!entry) return notFound(docPath)

  // Defense in depth: the resolved path must stay inside `.wisch/history/<folder>/`.
  if (!isHistoryEntryPath(folder, entry.file)) return notFound(docPath)

  const result = await readText(provider, entryPath(folder, entry.file))
  if (!result.ok) return result
  return { ok: true, value: result.value.text }
}

/**
 * Moves a document's history mapping to its new path. History folders and
 * entries stay untouched; only `.wisch/history/index.json` changes.
 *
 * Returns whether a mapping existed for `from`.
 */
export async function renameDocumentHistory(
  provider: StorageProvider,
  from: string,
  to: string,
): Promise<StorageResult<boolean>> {
  const normalizedFrom = normalizePath(from)
  if (!normalizedFrom.ok) return normalizedFrom
  const normalizedTo = normalizePath(to)
  if (!normalizedTo.ok) return normalizedTo

  const source = normalizedFrom.value
  const target = normalizedTo.value
  const index = await loadIndex(provider)
  if (!index.ok) return index

  const folder = index.value.map[source]
  if (!folder) return { ok: true, value: false }
  if (source === target) return { ok: true, value: true }

  const next = { ...index.value.map }
  delete next[source]
  next[target] = folder
  const written = await writeIndex(provider, next, index.value.versionTag)
  if (!written.ok) return written
  return { ok: true, value: true }
}

/**
 * Removes automatic entries that retention drops at `now`, deleting their
 * source files and rewriting the manifest. `named` and `sent` entries are
 * never removed.
 */
export async function pruneEntries(
  provider: StorageProvider,
  documentPath: string,
  now: Date | number = new Date(),
): Promise<StorageResult<PruneResult>> {
  const normalized = normalizePath(documentPath)
  if (!normalized.ok) return normalized
  const docPath = normalized.value

  const index = await loadIndex(provider)
  if (!index.ok) return index
  const folder = index.value.map[docPath]
  if (!folder) return { ok: true, value: { kept: [], removed: [] } }

  const manifest = await loadManifest(provider, folder)
  if (!manifest.ok) return manifest
  const entries = manifest.value.entries
  const kept = selectEntriesToKeep(entries, now)
  const keptIds = new Set(kept.map(entry => entry.id))
  const removed = entries.filter(entry => !keptIds.has(entry.id))
  if (removed.length === 0) return { ok: true, value: { kept, removed } }

  const manifestWritten = await writeManifest(provider, folder, kept, manifest.value.versionTag)
  if (!manifestWritten.ok) return manifestWritten

  for (const entry of removed) {
    if (!isHistoryEntryPath(folder, entry.file)) continue
    const result = await provider.delete(entryPath(folder, entry.file))
    if (!result.ok && result.error.code !== 'not-found') return result
  }

  return { ok: true, value: { kept, removed } }
}

async function loadIndex(provider: StorageProvider): Promise<StorageResult<LoadedIndex>> {
  const result = await readText(provider, HISTORY_INDEX_PATH)
  if (!result.ok) {
    if (result.error.code === 'not-found') {
      return { ok: true, value: { map: {}, versionTag: null } }
    }
    return result
  }
  const parsed: unknown = JSON.parse(result.value.text)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${HISTORY_INDEX_PATH} must contain a JSON object mapping document paths to history folders.`)
  }
  const map: Record<string, string> = {}
  for (const [path, folder] of Object.entries(parsed)) {
    if (typeof folder !== 'string' || !folder) {
      throw new Error(`${HISTORY_INDEX_PATH} has an invalid folder for ${path}.`)
    }
    if (!isSafeSegment(folder)) {
      throw new Error(`${HISTORY_INDEX_PATH} has an invalid folder ${folder} for ${path}.`)
    }
    map[path] = folder
  }
  return { ok: true, value: { map, versionTag: result.value.versionTag } }
}

async function writeIndex(
  provider: StorageProvider,
  map: Record<string, string>,
  versionTag: VersionTag | null,
): Promise<StorageResult<void>> {
  const sorted: Record<string, string> = {}
  for (const key of Object.keys(map).sort((a, b) => a.localeCompare(b))) {
    sorted[key] = map[key]
  }
  const result = await writeText(
    provider,
    HISTORY_INDEX_PATH,
    `${JSON.stringify(sorted, null, 2)}\n`,
    versionTag,
  )
  return result.ok ? { ok: true, value: undefined } : result
}

async function loadManifest(provider: StorageProvider, folder: string): Promise<StorageResult<LoadedManifest>> {
  const path = manifestPath(folder)
  const result = await readText(provider, path)
  if (!result.ok) {
    if (result.error.code === 'not-found') {
      return { ok: true, value: { entries: [], versionTag: null } }
    }
    return result
  }
  const parsed: unknown = JSON.parse(result.value.text)
  if (!Array.isArray(parsed)) {
    throw new Error(`${path} must contain a JSON array of history entries.`)
  }
  const entries = parsed.map((value, index) => validateEntry(value, path, index))
  return { ok: true, value: { entries, versionTag: result.value.versionTag } }
}

async function writeManifest(
  provider: StorageProvider,
  folder: string,
  entries: HistoryEntry[],
  versionTag: VersionTag | null,
): Promise<StorageResult<void>> {
  const result = await writeText(
    provider,
    manifestPath(folder),
    `${JSON.stringify(entries, null, 2)}\n`,
    versionTag,
  )
  return result.ok ? { ok: true, value: undefined } : result
}

function validateEntry(value: unknown, path: string, index: number): HistoryEntry {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${path} entry ${index} is not an object.`)
  }
  const raw = value as Record<string, unknown>
  if (
    typeof raw.id !== 'string' ||
    typeof raw.createdAt !== 'string' ||
    typeof raw.kind !== 'string' ||
    !ENTRY_KINDS.has(raw.kind as HistoryEntryKind) ||
    typeof raw.file !== 'string'
  ) {
    throw new Error(`${path} entry ${index} is missing required fields.`)
  }
  if (!isSafeSegment(raw.file)) {
    throw new Error(`${path} entry ${index} has an unsafe file name.`)
  }
  const entry: HistoryEntry = {
    id: raw.id,
    createdAt: raw.createdAt,
    kind: raw.kind as HistoryEntryKind,
    file: raw.file,
  }
  if (typeof raw.name === 'string') entry.name = raw.name
  if (typeof raw.note === 'string') entry.note = raw.note
  return entry
}

/** A stable, path-safe folder id derived from the document path at creation. */
function folderIdForPath(path: string): string {
  const filename = path.split('/').pop() ?? 'document'
  const stem = filename.replace(/\.md$/i, '')
  const slug = stem
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 40) || 'document'
  return `${slug}-${fnv1a(path)}`
}

function nextFolderId(path: string, map: Record<string, string>): string {
  const base = folderIdForPath(path)
  const used = new Set(Object.values(map))
  if (!used.has(base)) return base
  for (let suffix = 2; ; suffix++) {
    const candidate = `${base}-${suffix}`
    if (!used.has(candidate)) return candidate
  }
}

function fnv1a(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/** ISO timestamp made safe for file names on every platform (colons become hyphens). */
function fileTimestamp(createdAt: string): string {
  return createdAt.replace(/:/g, '-')
}

function nextEntryId(createdAt: string, kind: HistoryEntryKind, entries: readonly HistoryEntry[]): string {
  const base = `${fileTimestamp(createdAt)}-${kind}`
  const used = new Set(entries.map(entry => entry.id))
  if (!used.has(base)) return base
  for (let suffix = 2; ; suffix++) {
    const candidate = `${base}-${suffix}`
    if (!used.has(candidate)) return candidate
  }
}

function newestFirst(entries: readonly HistoryEntry[]): HistoryEntry[] {
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => {
      const byTime = Date.parse(b.entry.createdAt) - Date.parse(a.entry.createdAt)
      if (byTime !== 0 && !Number.isNaN(byTime)) return byTime
      return b.index - a.index
    })
    .map(item => item.entry)
}

function manifestPath(folder: string): string {
  return `${HISTORY_ROOT}/${folder}/entries.json`
}

function entryPath(folder: string, file: string): string {
  return `${HISTORY_ROOT}/${folder}/${file}`
}

/** Returns `true` only when the entry resolves inside `.wisch/history/<folder>/`. */
function isHistoryEntryPath(folder: string, file: string): boolean {
  if (!isSafeSegment(folder) || !isSafeSegment(file)) return false
  return entryPath(folder, file).startsWith(`${HISTORY_ROOT}/${folder}/`)
}

function notFound(path: StoragePath): StorageResult<never> {
  const error: StorageError = { code: 'not-found', path }
  return { ok: false, error }
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}
