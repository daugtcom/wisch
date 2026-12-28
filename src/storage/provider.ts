/** Opaque per-file token chosen by the provider; it changes whenever the file's content may have changed. */
export type VersionTag = string

/** A workspace-relative, normalized POSIX path such as `bids/2026/response.md`. */
export type StoragePath = string

export type StorageEntry =
  | { kind: 'file'; path: StoragePath; size: number; versionTag: VersionTag }
  | { kind: 'directory'; path: StoragePath }

/** Watch events are about files only; removing a folder emits `deleted` for each file inside it. */
export type StorageEvent =
  | { type: 'created' | 'changed'; path: StoragePath; versionTag: VersionTag }
  | { type: 'deleted'; path: StoragePath }

export type StorageError =
  | { code: 'invalid-path'; path: string }
  | { code: 'not-found'; path: StoragePath }
  | { code: 'conflict'; path: StoragePath; actualVersionTag: VersionTag | null }
  | { code: 'permission-lost' }
  | { code: 'target-exists'; path: StoragePath }
  | { code: 'missing-template'; path: string }

export type StorageResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: StorageError }

export type StorageListener = (event: StorageResult<StorageEvent>) => void

export type Unsubscribe = () => void

/**
 * File operations on one workspace. Paths may be given unnormalized and are
 * normalized with `normalizePath`; results and events always use normalized paths.
 */
export interface StorageProvider {
  /** Every file and directory in the workspace, in no particular order. */
  list(): Promise<StorageResult<StorageEntry[]>>
  read(path: string): Promise<StorageResult<{ bytes: Uint8Array; versionTag: VersionTag }>>
  /**
   * Creates missing parent directories. Omit `expectedVersionTag` to write
   * unconditionally, pass `null` to create only if absent.
   */
  write(
    path: string,
    bytes: Uint8Array,
    expectedVersionTag?: VersionTag | null,
  ): Promise<StorageResult<VersionTag>>
  /** Deletes a file. Omit `expectedVersionTag` to delete unconditionally. */
  delete(path: string, expectedVersionTag?: VersionTag): Promise<StorageResult<void>>
  /** Creates a directory and any missing parents. Providers that cannot store empty directories omit this. */
  mkdir?(path: string): Promise<StorageResult<void>>
  /** Removes an empty directory. */
  deleteDirectory?(path: string): Promise<StorageResult<void>>
  /**
   * Reports changes by any writer, including this provider. A failed result
   * (such as `permission-lost`) ends the subscription.
   */
  watch(listener: StorageListener): Promise<StorageResult<Unsubscribe>>
}

export async function readText(
  provider: StorageProvider,
  path: string,
): Promise<StorageResult<{ text: string; versionTag: VersionTag }>> {
  const result = await provider.read(path)
  if (!result.ok) return result
  const { bytes, versionTag } = result.value
  // Keep the BOM on editable Markdown so a subsequent write can preserve it.
  const decoder = new TextDecoder('utf-8', { ignoreBOM: /\.md$/i.test(path) })
  return { ok: true, value: { text: decoder.decode(bytes), versionTag } }
}

export function writeText(
  provider: StorageProvider,
  path: string,
  text: string,
  expectedVersionTag?: VersionTag | null,
): Promise<StorageResult<VersionTag>> {
  return provider.write(path, new TextEncoder().encode(text), expectedVersionTag)
}

/**
 * Resolves `.`, `..` and repeated or trailing slashes. Rejects empty paths,
 * absolute paths, drive letters, backslashes, NUL and `..` escaping the workspace.
 */
export function normalizePath(path: string): StorageResult<StoragePath> {
  const invalid = { ok: false, error: { code: 'invalid-path', path } } as const
  if (path.startsWith('/') || path.includes('\\') || path.includes('\0')) return invalid

  const parts: string[] = []
  for (const part of path.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!parts.pop()) return invalid
    } else {
      parts.push(part)
    }
  }
  const normalized = parts.join('/')
  if (!normalized || /^[a-z]:/i.test(normalized)) return invalid
  return { ok: true, value: normalized }
}
