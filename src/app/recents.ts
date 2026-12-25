import { storageKey } from '../storage/local-ui'

/** Recently opened documents and folders, newest first, kept in this browser only. */
export type Recent =
  | { kind: 'document'; workspace: string; workspaceName: string; path: string; label: string; openedAt: number }
  | { kind: 'folder'; workspace: string; workspaceName: string; openedAt: number }

const key = () => storageKey('recents')
export const RECENT_LIMIT = 12
type RecentDocument = Extract<Recent, { kind: 'document' }>

/** Folder recents live with their handles in IndexedDB, including migrated folders. */
export function readRecents(): RecentDocument[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(key()) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter(item => item?.kind === 'document') : []
  } catch {
    return []
  }
}

export function remember(item: RecentDocument) {
  const rest = readRecents().filter(other => other.workspace !== item.workspace || other.path !== item.path)
  localStorage.setItem(key(), JSON.stringify([item, ...rest].slice(0, RECENT_LIMIT)))
}

export function forgetDocument(workspace: string, path: string) {
  const rest = readRecents().filter(item => item.workspace !== workspace || item.path !== path)
  localStorage.setItem(key(), JSON.stringify(rest))
}

/** The document a returning user lands in. */
export function lastDocument() {
  return readRecents().at(0)
}
