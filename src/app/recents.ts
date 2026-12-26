/** Recently opened documents and folders, newest first, kept in this browser only. */
export type Recent =
  | { kind: 'document'; workspace: string; workspaceName: string; path: string; label: string; openedAt: number }
  | { kind: 'folder'; workspace: string; workspaceName: string; openedAt: number }

export const RECENT_LIMIT = 12
type RecentDocument = Extract<Recent, { kind: 'document' }>

/** Folder recents live with their handles in IndexedDB, including migrated folders. */
export function readRecents(scope: string | undefined): RecentDocument[] {
  if (!scope) return []
  try {
    const parsed = JSON.parse(localStorage.getItem(`${scope}recents`) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter(item => item?.kind === 'document') : []
  } catch {
    return []
  }
}

export function remember(scope: string | undefined, item: RecentDocument) {
  if (!scope) return
  const rest = readRecents(scope).filter(other => other.path !== item.path)
  localStorage.setItem(`${scope}recents`, JSON.stringify([item, ...rest].slice(0, RECENT_LIMIT)))
}

export function forgetDocument(scope: string | undefined, path: string) {
  if (!scope) return
  const rest = readRecents(scope).filter(item => item.path !== path)
  localStorage.setItem(`${scope}recents`, JSON.stringify(rest))
}

/** The document a returning user lands in. */
export function lastDocument(scope: string | undefined) {
  return readRecents(scope).at(0)
}
