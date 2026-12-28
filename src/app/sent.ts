import { currentCore, isCalendarDate as isSentDate, localDateString } from '../core-wasm'
import { recordEntry, type HistoryEntry } from '../core-wasm/history'
import type { StorageError, StorageProvider, StorageResult } from '../storage'
import { sameInputs, type Analysis, type EngineWorkspace, type Request } from '../render/engine/workspace'

export { isSentDate, localDateString }

/** Freeze the draft date without reserializing the rest of the frontmatter. */
export async function applySentDate(source: string, date: string): Promise<{ ok: true; source: string } | { ok: false; message: string }> {
  if (!await isSentDate(date)) return { ok: false, message: 'Choose a valid date.' }
  const core = currentCore()
  const updated = await core.setFieldValue(source, ['date'], { value: date })
  if (updated.error || (await core.parseDocument(updated.source, '')).data.date !== date) {
    return { ok: false, message: 'Fix the document frontmatter before marking it as sent.' }
  }
  return { ok: true, source: updated.source }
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
export async function sentEntryFields(note: string, date: string, now: Date = new Date()): Promise<SentEntryFields> {
  if (!await isSentDate(date)) throw new Error('Choose a valid date.')
  const trimmed = note.trim()
  const [year, month, day] = date.split('-').map(Number)
  const sentAt = new Date(now)
  sentAt.setFullYear(year, month - 1, day)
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

/** The PDF on screen, with what it was made from. */
export interface ShownPdf {
  analysis: Analysis
  pdf: Uint8Array
}

export type RenderSentPdfResult =
  | { ok: true; pdf: Uint8Array }
  | { ok: false; message: string }

/**
 * The PDF for "Mark as sent": the source is checked against the workspace as
 * it is now, and blocking problems stop the export. The preview's bytes are
 * used when it was made from exactly those inputs, otherwise the same engine
 * typesets again.
 */
export async function renderSentPdf(
  engine: EngineWorkspace,
  request: Request,
  shown?: ShownPdf,
): Promise<RenderSentPdfResult> {
  try {
    const analysis = await engine.analyze(request, { keep: true })
    if (!analysis.canExport) {
      const count = analysis.blocking.length
      return {
        ok: false,
        message: count === 1
          ? 'The PDF cannot be saved while 1 problem blocks export.'
          : `The PDF cannot be saved while ${count} problems block export.`,
      }
    }
    if (shown && sameInputs(shown.analysis, analysis)) return { ok: true, pdf: shown.pdf }
    const { pdf } = await engine.render(analysis, { keep: true })
    return { ok: true, pdf }
  } catch (error) {
    // The engine reports problems as strings.
    return { ok: false, message: error instanceof Error ? error.message : String(error) || 'The PDF could not be rendered.' }
  }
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
  if (!await isSentDate(input.date)) return { ok: false, message: 'Choose a valid date.' }
  const fields = await sentEntryFields(input.note, input.date, input.now ?? new Date())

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
