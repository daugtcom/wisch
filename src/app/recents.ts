/** Recently opened documents and folders, newest first, kept in this browser only. */
export type Recent =
  | { kind: 'document'; workspace: string; workspaceName: string; path: string; label: string; openedAt: number }
  | { kind: 'folder'; workspace: string; workspaceName: string; openedAt: number }

const KEY = 'wisch:recents'
const LIMIT = 12

export function readRecents(): Recent[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function sameItem(a: Recent, b: Recent) {
  if (a.kind !== b.kind || a.workspace !== b.workspace) return false
  return a.kind === 'folder' || (b.kind === 'document' && a.path === b.path)
}

export function remember(item: Recent) {
  const rest = readRecents().filter(other => !sameItem(other, item))
  localStorage.setItem(KEY, JSON.stringify([item, ...rest].slice(0, LIMIT)))
}

export function forgetDocument(workspace: string, path: string) {
  const rest = readRecents().filter(item => !(item.kind === 'document' && item.workspace === workspace && item.path === path))
  localStorage.setItem(KEY, JSON.stringify(rest))
}

/** The document a returning user lands in. */
export function lastDocument() {
  return readRecents().find(item => item.kind === 'document')
}
