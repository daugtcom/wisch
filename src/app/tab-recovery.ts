import type { StorageProvider, VersionTag } from '../core/storage'

/** Stores live across route changes, and disappear when the page reloads. */
const stores = new Map<string, TabRecoveryStore>()

export function tabRecoveryStore(scope: string): TabRecoveryStore {
  let store = stores.get(scope)
  if (!store) {
    store = new TabRecoveryStore(scope)
    stores.set(scope, store)
  }
  return store
}

/**
 * A bookmark can still point to the same locator after its folder was replaced.
 * The saved file versions are the available evidence that its drafts still
 * belong there. A mismatch retires the entire store, including other paths.
 */
export class TabRecoveryStore {
  private readonly drafts = new Map<string, { source: string; base: VersionTag }>()

  constructor(private readonly scope: string) {}

  save(path: string, source: string, base: VersionTag | null) {
    if (base === null || stores.get(this.scope) !== this) return
    this.drafts.set(path, { source, base })
  }

  remove(path: string) {
    this.drafts.delete(path)
  }

  /**
   * Accounts for Wisch's own write finishing after its editor closed, so the
   * new file version is not mistaken for a replaced folder.
   */
  wrote(path: string, content: string, before: VersionTag | null, after: VersionTag) {
    const draft = this.drafts.get(path)
    if (!draft || draft.base !== before) return
    if (draft.source === content) this.drafts.delete(path)
    else draft.base = after
  }

  async checkOtherDrafts(provider: StorageProvider, opening: string) {
    for (const [path, draft] of this.drafts) {
      if (path === opening) continue
      const current = await provider.read(path).catch(() => undefined)
      if (!current?.ok || current.value.versionTag !== draft.base) {
        this.retire()
        return
      }
    }
  }

  restore(path: string, current: VersionTag | null): string | undefined {
    const draft = this.drafts.get(path)
    if (!draft) return undefined
    if (draft.base === current) return draft.source
    this.retire()
    return undefined
  }

  private retire() {
    this.drafts.clear()
    if (stores.get(this.scope) === this) stores.delete(this.scope)
  }
}
