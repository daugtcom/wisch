import { recordEntry, type HistoryEntry } from '../core/history'
import {
  renderDocument,
  type LoadBuiltinFonts,
  type RenderTypst,
} from '../core/pipeline'
import type { StorageError, StorageProvider, StorageResult } from '../core/storage'
import type { WorkspaceIndex } from '../core/workspace'

/** Today as `YYYY-MM-DD` in the user's local calendar. */
export function localDateString(date: Date = new Date()): string {
  const year = String(date.getFullYear()).padStart(4, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** True only for a real calendar date written as `YYYY-MM-DD`. */
export function isSentDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(year, month - 1, day)
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
}

/**
 * Path for the exported PDF next to `documentPath`:
 * `<folder>/<name>.<YYYY-MM-DD>.pdf`, or `-2`, `-3`, … when `suffix` is 2, 3, ….
 */
export function sentFileName(documentPath: string, date: string, suffix = 1): string {
  const slash = documentPath.lastIndexOf('/')
  const folder = slash === -1 ? '' : documentPath.slice(0, slash + 1)
  const filename = documentPath.slice(slash + 1)
  const stem = filename.replace(/\.md$/i, '').trim() || 'document'
  const base = `${stem}.${date}`
  return suffix <= 1 ? `${folder}${base}.pdf` : `${folder}${base}-${suffix}.pdf`
}

export interface SentEntryFields {
  /** History entry name: the note, or "Sent <date>" when there is no note. */
  name: string
  /** Trimmed note, present only when the user wrote one. */
  note?: string
  /** Timestamp used as the entry's `createdAt`: the chosen date at the current local time. */
  now: Date
}

/** Builds the history entry fields for "Mark as sent". */
export function sentEntryFields(note: string, date: string, now: Date = new Date()): SentEntryFields {
  if (!isSentDate(date)) throw new Error('Choose a valid date.')
  const trimmed = note.trim()
  const [year, month, day] = date.split('-').map(Number)
  const sentAt = new Date(
    year,
    month - 1,
    day,
    now.getHours(),
    now.getMinutes(),
    now.getSeconds(),
    now.getMilliseconds(),
  )
  return {
    name: trimmed || `Sent ${date}`,
    ...(trimmed ? { note: trimmed } : {}),
    now: sentAt,
  }
}

/** Local calendar date (`YYYY-MM-DD`) of a history entry's ISO timestamp. */
export function sentEntryDate(entry: Pick<HistoryEntry, 'createdAt'>): string {
  const date = new Date(entry.createdAt)
  return Number.isNaN(date.getTime()) ? '' : localDateString(date)
}

/** The small status bar label for the latest sent entry: "Sent <date>". */
export function sentStatusLabel(entry: Pick<HistoryEntry, 'createdAt'>): string {
  const date = sentEntryDate(entry)
  return date ? `Sent ${date}` : 'Sent'
}

export interface SaveSentPdfResult {
  path: string
  versionTag: string
}

/**
 * Saves `pdf` next to the document as `<name>.<date>.pdf`. Existing files are
 * never overwritten: `-2`, `-3`, … are tried with an exclusive create.
 */
export async function saveSentPdf(
  provider: StorageProvider,
  documentPath: string,
  date: string,
  pdf: Uint8Array,
): Promise<StorageResult<SaveSentPdfResult>> {
  for (let suffix = 1; suffix <= 1000; suffix++) {
    const path = sentFileName(documentPath, date, suffix)
    const written = await provider.write(path, pdf, null)
    if (written.ok) return { ok: true, value: { path, versionTag: written.value } }
    if (written.error.code === 'conflict' || written.error.code === 'target-exists') continue
    return written
  }
  return { ok: false, error: { code: 'target-exists', path: sentFileName(documentPath, date) } }
}

function storageMessage(error: StorageError, fallback: string): string {
  switch (error.code) {
    case 'permission-lost': return 'Wisch lost access to this folder.'
    case 'conflict': return 'The file changed outside Wisch.'
    case 'not-found': return 'The file no longer exists.'
    case 'invalid-path': return 'The file path is not valid.'
    default: return fallback
  }
}

export interface RenderSentPdfInput {
  provider: StorageProvider
  index?: WorkspaceIndex
  path: string
  source: string
  render: RenderTypst
  loadBuiltinFonts?: LoadBuiltinFonts
  browserLocale?: string
}

export type RenderSentPdfResult =
  | { ok: true; pdf: Uint8Array }
  | { ok: false; message: string }

/**
 * Renders the PDF for "Mark as sent" through the export pipeline. Blocking
 * diagnostics stop the export and come back as a readable message.
 */
export async function renderSentPdf(input: RenderSentPdfInput): Promise<RenderSentPdfResult> {
  let rendered
  try {
    rendered = await renderDocument({
      provider: input.provider,
      ...(input.index ? { index: input.index } : {}),
      path: input.path,
      source: input.source,
      render: input.render,
      ...(input.loadBuiltinFonts ? { loadBuiltinFonts: input.loadBuiltinFonts } : {}),
      ...(input.browserLocale ? { browserLocale: input.browserLocale } : {}),
      mode: 'export',
    })
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'The PDF could not be rendered.' }
  }
  if (!rendered.ok) {
    return { ok: false, message: rendered.error.message ?? 'The document could not be read for export.' }
  }
  const result = rendered.value.result
  if (result.ok) return { ok: true, pdf: result.pdf }
  if (result.code === 'blocked') {
    const count = result.blocking.length
    return {
      ok: false,
      message: count === 1
        ? 'The PDF cannot be saved while 1 problem blocks export.'
        : `The PDF cannot be saved while ${count} problems block export.`,
    }
  }
  return { ok: false, message: result.message || 'The PDF could not be rendered.' }
}

export interface MarkSentInput {
  provider: StorageProvider
  path: string
  /** The exact saved source to keep in history. */
  source: string
  note: string
  /** Chosen date as `YYYY-MM-DD`. */
  date: string
  /** When given, also saves this PDF next to the document. */
  pdf?: Uint8Array
  now?: Date
}

export type MarkSentResult =
  | { ok: true; entry: HistoryEntry; pdfPath?: string }
  | { ok: false; message: string }

/**
 * Records a kept `sent` history entry and, when `pdf` is given, writes the PDF
 * next to the document without overwriting anything. The PDF never enters
 * history; history keeps only the document source.
 */
export async function markSent(input: MarkSentInput): Promise<MarkSentResult> {
  if (!isSentDate(input.date)) return { ok: false, message: 'Choose a valid date.' }
  const fields = sentEntryFields(input.note, input.date, input.now ?? new Date())

  let savedPdf: SaveSentPdfResult | undefined
  if (input.pdf) {
    const saved = await saveSentPdf(input.provider, input.path, input.date, input.pdf)
    if (!saved.ok) return { ok: false, message: storageMessage(saved.error, 'The PDF could not be saved next to the document.') }
    savedPdf = saved.value
  }

  let recorded
  try {
    recorded = await recordEntry(input.provider, input.path, input.source, {
      kind: 'sent',
      name: fields.name,
      ...(fields.note !== undefined ? { note: fields.note } : {}),
      now: fields.now,
    })
  } catch {
    if (savedPdf) await input.provider.delete(savedPdf.path, savedPdf.versionTag)
    return { ok: false, message: 'The history entry could not be saved.' }
  }
  if (!recorded.ok) {
    if (savedPdf) await input.provider.delete(savedPdf.path, savedPdf.versionTag)
    return { ok: false, message: recorded.error.code === 'permission-lost' ? 'Wisch lost access to this folder.' : 'The history entry could not be saved.' }
  }
  if (!recorded.value) {
    if (savedPdf) await input.provider.delete(savedPdf.path, savedPdf.versionTag)
    return { ok: false, message: 'The history entry could not be saved.' }
  }
  return {
    ok: true,
    entry: recorded.value,
    ...(savedPdf ? { pdfPath: savedPdf.path } : {}),
  }
}
