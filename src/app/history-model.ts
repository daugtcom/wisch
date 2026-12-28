/**
 * Pure view model for the History panel: entry labels and times, and the
 * changed-fields-first / word-level text diff built from a CompareResult.
 */
import type { HistoryEntry, HistoryEntryKind } from '../core-wasm/history'
import type { CompareResult, FieldChange } from '../core-wasm/history'

export const HISTORY_KIND_LABEL: Record<HistoryEntryKind, string> = {
  created: 'Created',
  'agent-edit': 'Agent edit',
  export: 'Export',
  idle: 'Idle save',
  named: 'Named',
  sent: 'Sent',
}

export function historyKindLabel(kind: HistoryEntryKind): string {
  return HISTORY_KIND_LABEL[kind] ?? kind
}

/** The entry's own name, or its kind label when it has none. */
export function historyEntryLabel(entry: Pick<HistoryEntry, 'kind' | 'name' | 'note'>): string {
  const name = entry.name?.trim()
  if (name) return name
  const note = entry.note?.trim()
  if (note) return note
  return historyKindLabel(entry.kind)
}

/** Secondary text for an entry: the note when it differs from the name. */
export function historyEntryDetail(entry: Pick<HistoryEntry, 'name' | 'note'>): string | undefined {
  const note = entry.note?.trim()
  if (!note || note === entry.name?.trim()) return undefined
  return note
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

function clock(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

/**
 * Local time label for an entry: "Today 14:05", "Yesterday 09:12", or
 * "2026-12-19 14:05" for older entries.
 */
export function formatHistoryTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const day = localDayKey(date)
  if (day === localDayKey(now)) return `Today ${clock(date)}`
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (day === localDayKey(yesterday)) return `Yesterday ${clock(date)}`
  return `${day} ${clock(date)}`
}

export const MISSING_FIELD = '—'

/** A frontmatter value as shown in a field change row. */
export function formatFieldValue(value: unknown): string {
  if (value === undefined) return MISSING_FIELD
  if (value === null) return 'null'
  if (typeof value === 'string') return value === '' ? '""' : value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

export interface DiffFieldView {
  path: string
  kind: FieldChange['kind']
  before: string
  after: string
  /** `path: before → after`, e.g. `term_months: 12 → 24`. */
  text: string
}

export interface DiffSegmentView {
  /** Index in the CompareResult text array, as restoreTextChanges expects. */
  index: number
  kind: 'equal' | 'added' | 'removed'
  value: string
  /** True for added and removed segments, which can be restored individually. */
  changed: boolean
  /** 1-based number among the changed segments, for checkbox labels. */
  changeNumber?: number
}

export interface DiffView {
  fields: DiffFieldView[]
  segments: DiffSegmentView[]
  /** Indexes of the changed text segments (the default restore selection). */
  changedIndexes: number[]
  fieldsUnavailable: boolean
  hasChanges: boolean
}

export function diffFieldView(change: FieldChange): DiffFieldView {
  const before = formatFieldValue(change.before)
  const after = formatFieldValue(change.after)
  return {
    path: change.path,
    kind: change.kind,
    before,
    after,
    text: `${change.path}: ${before} → ${after}`,
  }
}

/** Turns a compare result into the panel's view model: fields first, then text. */
export function buildDiffView(result: CompareResult): DiffView {
  const fields = result.fields.map(diffFieldView)
  const changedIndexes: number[] = []
  let changeNumber = 0
  const segments: DiffSegmentView[] = result.text.map((change, index) => {
    const changed = change.kind === 'added' || change.kind === 'removed'
    if (changed) {
      changedIndexes.push(index)
      changeNumber += 1
    }
    return {
      index,
      kind: change.kind,
      value: change.value,
      changed,
      ...(changed ? { changeNumber } : {}),
    }
  })
  return {
    fields,
    segments,
    changedIndexes,
    fieldsUnavailable: result.fieldsUnavailable === true,
    hasChanges: fields.length > 0 || changedIndexes.length > 0,
  }
}

/** Adds or removes a text-change index from the restore selection. */
export function toggleTextSelection(selected: readonly number[], index: number): number[] {
  return selected.includes(index)
    ? selected.filter(candidate => candidate !== index)
    : [...selected, index].sort((a, b) => a - b)
}
