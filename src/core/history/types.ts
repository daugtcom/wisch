/** Every history folder and metadata file lives below this workspace-relative path. */
export const HISTORY_ROOT = '.wisch/history'

/** Maps current document paths to their history folder ids. */
export const HISTORY_INDEX_PATH = `${HISTORY_ROOT}/index.json`

export type HistoryEntryKind =
  | 'created'
  | 'agent-edit'
  | 'export'
  | 'idle'
  | 'named'
  | 'sent'

export const AUTOMATIC_HISTORY_KINDS: readonly HistoryEntryKind[] = [
  'created',
  'agent-edit',
  'export',
  'idle',
]

/** Kinds that are always recorded and never removed by retention. */
export const KEPT_HISTORY_KINDS: readonly HistoryEntryKind[] = ['named', 'sent']

/** One snapshot of a document's exact source. */
export interface HistoryEntry {
  id: string
  /** ISO 8601 timestamp in UTC. */
  createdAt: string
  kind: HistoryEntryKind
  /** User-chosen name for a `named` entry, or note metadata. */
  name?: string
  /** Note for a `sent` entry, for example "Sent to Stadt Wien". */
  note?: string
  /** File name inside the document's history folder. */
  file: string
}

export interface RecordEntryOptions {
  kind: HistoryEntryKind
  name?: string
  note?: string
  now?: Date
}

export interface PruneResult {
  kept: HistoryEntry[]
  removed: HistoryEntry[]
}
