/**
 * Outside changes, conflicts and recovery drafts — core state machine for
 * one open document, plus the recovery drafts over a `StorageProvider`.
 *
 * A document tracker holds `baseVersionTag` (the version tag Wisch last
 * saved against) and `savedSource` (the source that tag corresponds to).
 * Edits made in the editor are tracked separately: while the local source
 * differs from `savedSource`, the document has unsaved edits.
 *
 * An outside change (watch event for the path whose version tag differs
 * from the base) never overwrites: with no unsaved edits the tracker emits
 * `reloaded` (the caller reloads) and adopts the external state; with
 * unsaved edits it emits `conflict` with the external content and keeps
 * both versions until the user resolves the conflict.
 */

import {
  readText,
  writeText,
  type StorageEvent,
  type StoragePath,
  type StorageProvider,
  type Unsubscribe,
  type VersionTag,
} from '../storage/provider'

/** Events a document tracker emits to its `onExternalChange` handler. */
export type TrackEvent =
  | { type: 'reloaded'; source: string; versionTag: VersionTag | null }
  | { type: 'conflict'; externalSource: string | null; externalVersionTag: VersionTag | null }

export type ConflictChoice = 'keep-mine' | 'keep-theirs' | 'keep-copy'

export type SaveResult =
  | { ok: true; versionTag: VersionTag }
  | { ok: false; conflict: { externalSource: string; externalVersionTag: VersionTag } }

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

interface PendingConflict {
  externalSource: string | null
  externalVersionTag: VersionTag | null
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
  const tracker = new TrackDocumentImpl(provider, path)
  await tracker.start()
  return tracker
}

class TrackDocumentImpl implements DocumentTracker {
  private readonly provider: StorageProvider
  private readonly path: StoragePath
  private base: VersionTag | null = null
  private saved: string | null = null
  private local: string | null = null
  private pending: PendingConflict | null = null
  private readonly handlers = new Set<(event: TrackEvent) => void>()

  constructor(provider: StorageProvider, path: string) {
    this.provider = provider
    this.path = path
  }

  get baseVersionTag(): VersionTag | null {
    return this.base
  }

  get savedSource(): string | null {
    return this.saved
  }

  get dirty(): boolean {
    return this.local !== null && this.local !== this.saved
  }

  async start(): Promise<void> {
    const result = await readText(this.provider, this.path)
    if (result.ok) {
      this.saved = result.value.text
      this.base = result.value.versionTag
      this.local = result.value.text
    }
    const watch = await this.provider.watch(event => this.onWatch(event))
    if (!watch.ok) return
    // Keep the subscription alive until the tracker is disposed.
    this.unsubscribeWatch = watch.value
  }

  /** Stops watching the provider. No further external-change events fire. */
  dispose(): void {
    this.unsubscribeWatch?.()
    this.unsubscribeWatch = undefined
  }

  private unsubscribeWatch: Unsubscribe | undefined

  private onWatch(event: { ok: true; value: StorageEvent } | { ok: false }): void {
    if (!event.ok) return
    const value = event.value
    if (value.path !== this.path) return
    if (value.type === 'deleted') {
      void this.handleDeletedState()
      return
    }
    if (this.base !== null && value.versionTag === this.base) return
    void this.handleExternalChange()
  }

  private async handleExternalChange(): Promise<void> {
    const result = await readText(this.provider, this.path)
    if (!result.ok) {
      this.handleDeletedState()
      return
    }
    const { text, versionTag } = result.value
    if (text === this.saved) {
      // The content matches what Wisch last saved (for example a stale event
      // or an identical rewrite): just adopt the newest tag, silently.
      this.base = versionTag
      return
    }
    if (this.dirty) {
      this.pending = { externalSource: text, externalVersionTag: versionTag }
      this.emit({ type: 'conflict', externalSource: text, externalVersionTag: versionTag })
      return
    }
    // No unsaved local edits: reload. The caller reloads from the provider;
    // adopt the external state as the new base.
    this.emit({ type: 'reloaded', source: text, versionTag: versionTag })
    this.base = versionTag
    this.saved = text
    this.local = text
  }

  private handleDeletedState(): void {
    if (this.dirty) {
      this.pending = { externalSource: null, externalVersionTag: null }
      this.emit({ type: 'conflict', externalSource: null, externalVersionTag: null })
      return
    }
    this.emit({ type: 'reloaded', source: '', versionTag: null })
    this.base = null
    this.saved = null
    this.local = null
  }

  onExternalChange(handler: (event: TrackEvent) => void): () => void {
    this.handlers.add(handler)
    return () => {
      this.handlers.delete(handler)
    }
  }

  private emit(event: TrackEvent): void {
    for (const handler of this.handlers) handler(event)
  }

  edit(source: string): void {
    this.local = source
  }

  async save(newSource: string): Promise<SaveResult> {
    const result = await writeText(this.provider, this.path, newSource, this.base ?? undefined)
    if (result.ok) {
      this.base = result.value
      this.saved = newSource
      this.local = newSource
      return { ok: true, versionTag: result.value }
    }
    if (result.error.code === 'conflict') {
      const external = await readText(this.provider, this.path)
      if (!external.ok) return { ok: false, conflict: { externalSource: newSource, externalVersionTag: '' } }
      this.pending = { externalSource: external.value.text, externalVersionTag: external.value.versionTag }
      this.emit({ type: 'conflict', externalSource: external.value.text, externalVersionTag: external.value.versionTag })
      return { ok: false, conflict: { externalSource: external.value.text, externalVersionTag: external.value.versionTag } }
    }
    throw new Error(`Unexpected storage error: ${result.error.code}`)
  }

  async resolveConflict(choice: ConflictChoice, mineSource?: string): Promise<ResolveResult> {
    const mine = mineSource ?? this.local ?? this.saved ?? ''
    const external = this.pending
    switch (choice) {
      case 'keep-mine': {
        // Write mine with the external tag (force overwrite with current tag;
        // after an external delete, create only if the file is still absent).
        const expected = external ? external.externalVersionTag : this.base ?? undefined
        const result = await writeText(this.provider, this.path, mine, expected)
        if (!result.ok) {
          return { ok: false, error: 'The file changed again while resolving.' }
        }
        this.base = result.value
        this.saved = mine
        this.local = mine
        this.pending = null
        return { ok: true, source: mine, versionTag: result.value }
      }
      case 'keep-theirs': {
        // Adopt the external source as the new base.
        if (!external) {
          return { ok: true, source: this.saved ?? '', versionTag: this.base ?? '' }
        }
        this.base = external.externalVersionTag
        this.saved = external.externalSource
        this.local = external.externalSource
        this.pending = null
        return {
          ok: true,
          source: external.externalSource ?? '',
          versionTag: external.externalVersionTag ?? '',
        }
      }
      case 'keep-copy': {
        // Write mine as `<name> (Wisch).md` (create-only; if exists use `(Wisch 2)` …)
        // and adopt the external source as the new base.
        const copyPath = await this.writeCopy(mine)
        if (!copyPath.ok) return { ok: false, error: 'Could not save a copy of the document.' }
        if (!external) {
          return { ok: true, source: this.saved ?? '', versionTag: this.base ?? '' }
        }
        this.base = external.externalVersionTag
        this.saved = external.externalSource
        this.local = external.externalSource
        this.pending = null
        return {
          ok: true,
          source: external.externalSource ?? '',
          versionTag: external.externalVersionTag ?? '',
        }
      }
      default:
        return { ok: false, error: 'Unknown choice.' }
    }
  }

  /** Finds a free copy path: `x (Wisch).md`, `x (Wisch 2).md`, … and writes `mine` there (create-only). */
  private async writeCopy(mine: string): Promise<{ ok: true; path: StoragePath } | { ok: false }> {
    const candidates: StoragePath[] = []
    const stem = this.path.replace(/\.md$/i, '')
    for (let n = 1; ; n++) {
      const suffix = n === 1 ? '' : ` ${n}`
      candidates.push(`${stem} (Wisch${suffix}).md`)
      if (n > 1000) break
    }
    for (const copyPath of candidates) {
      const result = await writeText(this.provider, copyPath, mine, null)
      if (result.ok) return { ok: true, path: copyPath }
      if (result.error.code !== 'conflict') return { ok: false }
    }
    return { ok: false }
  }
}
