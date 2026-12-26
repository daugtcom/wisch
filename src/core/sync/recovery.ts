/**
 * Recovery drafts: unsaved edits kept in browser storage so they survive a
 * browser restart, and are saved under the same conflict rule when folder
 * access returns.
 */

import { readText } from '../storage/provider'
import type { StoragePath, StorageProvider } from '../storage/provider'

/** A pending unsaved source, kept in a recovery store. */
export interface RecoveryDraft {
  path: StoragePath
  source: string
  savedAt: string
}

/** Persistent storage for recovery drafts. */
export interface RecoveryStore {
  save(path: StoragePath, source: string, savedAt: string): Promise<void>
  list(): Promise<RecoveryDraft[]>
  remove(path: StoragePath): Promise<void>
}

/** Minimal Storage-like surface used by {@link LocalStorageRecoveryStore}. */
export interface RecoveryStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
  key(index: number): string | null
  readonly length: number
}

const RECOVERY_KEY_PREFIX = 'wisch:recovery:'

/** In-memory {@link RecoveryStore}. */
export class MemoryRecoveryStore implements RecoveryStore {
  private readonly drafts = new Map<string, RecoveryDraft>()

  async save(path: StoragePath, source: string, savedAt: string): Promise<void> {
    this.drafts.set(path, { path, source, savedAt })
  }

  async list(): Promise<RecoveryDraft[]> {
    return [...this.drafts.values()]
  }

  async remove(path: StoragePath): Promise<void> {
    this.drafts.delete(path)
  }
}

/**
 * A `RecoveryStore` over `globalThis.localStorage`, guarded so it also works
 * in Node (where localStorage does not exist) when a Storage-like object is
 * injected.
 */
export class LocalStorageRecoveryStore implements RecoveryStore {
  private readonly storage: RecoveryStorage | null

  private readonly prefix: string

  /** `prefix` separates the drafts of folders that share one browser storage. */
  constructor(storage?: RecoveryStorage, prefix = RECOVERY_KEY_PREFIX) {
    this.prefix = prefix
    this.storage = storage ?? (globalThis.localStorage as RecoveryStorage | undefined) ?? null
  }

  async save(path: StoragePath, source: string, savedAt: string): Promise<void> {
    if (!this.storage) throw new Error('No localStorage available')
    this.storage.setItem(this.prefix + path, JSON.stringify({ path, source, savedAt }))
  }

  async list(): Promise<RecoveryDraft[]> {
    if (!this.storage) return []
    const drafts: RecoveryDraft[] = []
    for (let i = 0; i < this.storage.length; i++) {
      const key = this.storage.key(i)
      if (key === null || !key.startsWith(this.prefix)) continue
      const raw = this.storage.getItem(key)
      if (raw === null) continue
      try {
        const parsed = JSON.parse(raw) as RecoveryDraft
        if (parsed && typeof parsed === 'object' && typeof parsed.path === 'string') {
          drafts.push({ path: parsed.path, source: typeof parsed.source === 'string' ? parsed.source : '', savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : '' })
        }
      } catch {
        // Ignore corrupt entries.
      }
    }
    return drafts
  }

  async remove(path: StoragePath): Promise<void> {
    if (!this.storage) return
    this.storage.removeItem(this.prefix + path)
  }
}

/** A recovery entry returned by {@link recoverAfterReconnect}. */
export type RecoveryEntry =
  | { path: StoragePath; draftSource: string; currentSource: string; currentVersionTag: string }
  | { path: StoragePath; draftSource: string; missing: true }

/** Saves a recovery draft with the current time. */
export async function saveRecoveryDraft(store: RecoveryStore, path: StoragePath, source: string): Promise<void> {
  await store.save(path, source, new Date().toISOString())
}

/** Lists the recovery drafts in the store. */
export async function listRecoveryDrafts(store: RecoveryStore): Promise<RecoveryDraft[]> {
  return store.list()
}

/** Removes the recovery draft for `path`. */
export async function clearRecoveryDraft(store: RecoveryStore, path: StoragePath): Promise<void> {
  await store.remove(path)
}

/**
 * Recovers drafts after a reconnect: compares each draft with the provider's
 * current content. Equal drafts are removed; different drafts return a
 * conflict entry; missing files return a downloadable entry.
 */
export async function recoverAfterReconnect(provider: StorageProvider, store: RecoveryStore): Promise<RecoveryEntry[]> {
  const drafts = await store.list()
  const entries: RecoveryEntry[] = []
  for (const draft of drafts) {
    const result = await readText(provider, draft.path)
    if (!result.ok) {
      // The file is gone from the workspace: the draft can be downloaded.
      entries.push({ path: draft.path, draftSource: draft.source, missing: true })
      continue
    }
    if (result.value.text === draft.source) {
      await store.remove(draft.path)
      continue
    }
    entries.push({
      path: draft.path,
      draftSource: draft.source,
      currentSource: result.value.text,
      currentVersionTag: result.value.versionTag,
    })
  }
  return entries
}
