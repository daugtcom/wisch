/**
 * Workspace ZIP export and import, built on the StorageProvider contract.
 *
 * Pure TypeScript: no React, no browser-only APIs. All I/O goes through the
 * provider; the ZIP bytes are `Uint8Array` in and out.
 */
import { zipSync, unzipSync } from 'fflate'
import type { StorageProvider, StoragePath } from '../storage/provider'
import { normalizePath } from '../storage/provider'

/** First path segments that are excluded from ZIP export and import. */
const EXCLUDED_PREFIXES = new Set(['node_modules', '.git'])

/** Does any segment of this workspace-relative path name an excluded folder? */
function isExcludedPath(path: StoragePath): boolean {
  return path.split('/').some(segment => EXCLUDED_PREFIXES.has(segment))
}

/** Split a file path into its directory part and its file name / extension. */
function splitFilePath(path: StoragePath): { dir: StoragePath; base: string; ext: string } {
  const lastSep = path.lastIndexOf('/')
  const dir = lastSep === -1 ? '' : path.slice(0, lastSep)
  const fileName = lastSep === -1 ? path : path.slice(lastSep + 1)
  const lastDot = fileName.lastIndexOf('.')
  if (lastDot === -1) return { dir, base: fileName, ext: '' }
  return { dir, base: fileName.slice(0, lastDot), ext: fileName.slice(lastDot) }
}

/** The keep-both path for `path`: `<name> (imported).<ext>`. */
function keepBothPath(path: StoragePath, attempt: number): StoragePath {
  const { dir, base, ext } = splitFilePath(path)
  const fileName = dir ? `${dir}/${base}` : base
  const suffix = attempt === 1 ? ' (imported)' : ` (imported ${attempt})`
  return `${fileName}${suffix}${ext}`
}

/** Options for `importWorkspaceZip`. */
export interface ImportWorkspaceZipOptions {
  /**
   * How to handle files that already exist in the target workspace.
   * - default (omitted): `write(path, bytes, null)` (create-only); existing
   *   files are reported as conflicts and skipped.
   * - `'overwrite'`: overwrite existing files.
   * - `'keep-both'`: if a file exists, write it as `<name> (imported).<ext>`.
   */
  onExisting?: 'overwrite' | 'keep-both'
}

/** Summary of one skipped (conflicting) zip entry. */
export interface ZipConflict {
  /** The zip entry's path, as given in the archive. */
  path: string
}

/** A zip entry that was rejected because its path is unsafe. */
export interface ZipRejected {
  /** The unsafe path as found in the archive. */
  path: string
}

/** Result of a successful import. */
export interface ZipImportSuccessResult {
  ok: true
  /** Paths of files written to the workspace. */
  written: StoragePath[]
  /** Paths of files skipped because they already existed. */
  conflicts: ZipConflict[]
  /** Paths of zip entries rejected because they are unsafe. */
  rejected: ZipRejected[]
}

/** Result when the ZIP could not be parsed at all. */
export interface ZipImportErrorResult {
  ok: false
  /** Human-readable description of the failure. */
  error: string
}

/** The result of `importWorkspaceZip`. */
export type WorkspaceZipImportResult = ZipImportSuccessResult | ZipImportErrorResult

/**
 * Export a workspace as a ZIP archive.
 *
 * Every file from `provider.list()` is written with its exact
 * workspace-relative path, including `.wisch/` and other dot-folders,
 * excluding `node_modules/` and `.git/`. The file bytes are identical.
 */
export async function exportWorkspaceZip(provider: StorageProvider): Promise<Uint8Array> {
  const listResult = await provider.list()
  if (!listResult.ok) {
    throw new Error(`exportWorkspaceZip: list failed: ${listResult.error.code}`)
  }

  // Map each workspace-relative file path to its bytes.
  const files: { [path: string]: Uint8Array } = {}

  for (const entry of listResult.value) {
    if (entry.kind !== 'file') continue
    if (isExcludedPath(entry.path)) continue

    const readResult = await provider.read(entry.path)
    if (!readResult.ok) {
      throw new Error(
        `exportWorkspaceZip: read failed for ${entry.path}: ${readResult.error.code}`,
      )
    }
    files[entry.path] = readResult.value.bytes
  }

  return zipSync(files)
}

/**
 * Import a ZIP archive into a workspace through a storage provider.
 *
 * Directory entries and macOS `__MACOSX/` entries are ignored.
 * Zip entries with unsafe paths (absolute, `..`, backslashes, ...) are
 * rejected and never written.
 *
 * Never throws on a malformed zip: returns an error result.
 */
export async function importWorkspaceZip(
  provider: StorageProvider,
  zip: Uint8Array,
  options: ImportWorkspaceZipOptions = {},
): Promise<WorkspaceZipImportResult> {
  let unzipped: { [path: string]: Uint8Array }
  try {
    unzipped = unzipSync(zip)
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : 'Malformed ZIP archive',
    }
  }

  const written: StoragePath[] = []
  const conflicts: ZipConflict[] = []
  const rejected: ZipRejected[] = []

  for (const [zipPath, zipBytes] of Object.entries(unzipped)) {
    // Ignore directory entries (paths ending with '/').
    if (zipPath.endsWith('/')) continue

    // Ignore macOS __MACOSX/ entries.
    if (zipPath.startsWith('__MACOSX/')) continue

    // Reject unsafe paths; never write them.
    const normalized = normalizePath(zipPath)
    if (!normalized.ok) {
      rejected.push({ path: zipPath })
      continue
    }
    const path = normalized.value

    // Never write Git metadata or dependencies from an archive into a folder workspace.
    if (isExcludedPath(path)) {
      rejected.push({ path: zipPath })
      continue
    }

    // Get the entry's bytes (unzipSync yields Uint8Array, but be defensive).
    const bytes = zipBytes instanceof Uint8Array ? zipBytes : new Uint8Array(zipBytes)

    if (options.onExisting === 'overwrite') {
      // Overwrite existing files unconditionally.
      const writeResult = await provider.write(path, bytes)
      if (writeResult.ok) {
        written.push(path)
      } else {
        conflicts.push({ path })
      }
      continue
    }

    if (options.onExisting === 'keep-both') {
      // If the file already exists, write it as `<name> (imported).<ext>`.
      const readResult = await provider.read(path)
      if (readResult.ok) {
        // Never overwrite: take the first free "(imported N)" name.
        let keepPath: StoragePath | undefined
        for (let attempt = 1; attempt <= 100 && !keepPath; attempt++) {
          const candidate = keepBothPath(path, attempt)
          const writeResult = await provider.write(candidate, bytes, null)
          if (writeResult.ok) keepPath = candidate
          else if (writeResult.error.code !== 'conflict') break
        }
        if (keepPath) written.push(keepPath)
        else conflicts.push({ path })
      } else {
        // The file does not exist: create it at its original path.
        const writeResult = await provider.write(path, bytes, null)
        if (writeResult.ok) {
          written.push(path)
        } else {
          conflicts.push({ path })
        }
      }
      continue
    }

    // Default: create-only write; relies on the provider's conflict check.
    const writeResult = await provider.write(path, bytes, null)
    if (writeResult.ok) {
      written.push(path)
    } else if (writeResult.error.code === 'conflict') {
      conflicts.push({ path })
    } else {
      // Any other failure also means the file was not written.
      conflicts.push({ path })
    }
  }

  return { ok: true, written, conflicts, rejected }
}
