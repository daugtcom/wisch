import { currentCore } from '../../core-wasm'
import { normalizePath, readText, writeText } from '../storage/provider'
import type { StorageProvider } from '../storage/provider'
import { recordEntry } from './index'
import { listEntries, readEntry, compareEntries } from '../../core-wasm/history'
import { splitFieldPath, typedFieldPath } from '../agent-commands/edits'

function shortRestoredName(createdAt: string): string {
  const d = new Date(createdAt)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `Restored from ${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
}

async function findEntry(provider: StorageProvider, documentPath: string, entryId: string): Promise<any> {
  const listResult = await listEntries(provider, documentPath)
  if (!listResult.ok) return listResult
  const found = listResult.value.find(e => e.id === entryId)
  if (!found) return { ok: false, error: { code: 'not-found', path: documentPath } }
  return { ok: true, value: found }
}

/** Restore the whole document from a history entry, recording a new named entry. */
export async function restoreEntry(
  provider: StorageProvider,
  documentPath: string,
  entryId: string,
  options: { currentVersionTag?: string; now?: Date } = {},
): Promise<any> {
  const normalized = normalizePath(documentPath)
  if (!normalized.ok) return { ok: false, error: { code: 'invalid-path', path: documentPath } }
  const docPath = normalized.value

  const entryRes = await readEntry(provider, documentPath, entryId)
  if (!entryRes.ok) return entryRes
  const source = entryRes.value

  const curRes = await readText(provider, docPath)
  if (!curRes.ok) return curRes
  return commit(provider, docPath, curRes.value, entryId, source, options.currentVersionTag, options.now)
}

/**
 * Records the current text (skipped when it equals the latest entry), writes
 * the restored source if the document is still at the expected version, then
 * records the named "Restored from" entry. Nothing is written when stale.
 */
async function commit(
  provider: StorageProvider,
  docPath: string,
  current: { text: string; versionTag: string },
  entryId: string,
  source: string,
  currentVersionTag: string | undefined,
  now: Date = new Date(),
): Promise<any> {
  const expected = currentVersionTag ?? current.versionTag
  if (expected !== current.versionTag) {
    return { ok: false, error: { code: 'stale', path: docPath, currentVersionTag: current.versionTag } }
  }

  const entryMeta = await findEntry(provider, docPath, entryId)
  if (!entryMeta.ok) return { ok: false, error: { code: 'not-found', path: docPath } }
  const name = shortRestoredName(entryMeta.value.createdAt)

  // Text the user typed may never have been recorded; keep it before overwriting.
  const kept = await recordEntry(provider, docPath, current.text, { kind: 'idle', now })
  if (!kept.ok) return kept

  const writeRes = await writeText(provider, docPath, source, expected)
  if (!writeRes.ok) {
    const err = writeRes.error
    if (err.code === 'conflict') return { ok: false, error: { code: 'stale', path: docPath, currentVersionTag: err.actualVersionTag } }
    return { ok: false, error: err }
  }

  const recordRes = await recordEntry(provider, docPath, source, { kind: 'named', name, now })
  if (!recordRes.ok) return recordRes
  return { ok: true, value: { source, entry: recordRes.value } }
}

/**
 * Restore one field (dotted path) from the entry source's frontmatter into the
 * current source without serializing the rest of the frontmatter.
 */
export async function restoreField(
  provider: StorageProvider,
  documentPath: string,
  entryId: string,
  fieldPath: string,
  { currentVersionTag }: { currentVersionTag?: string } = {},
): Promise<any> {
  const normalized = normalizePath(documentPath)
  if (!normalized.ok) return { ok: false, error: { code: 'invalid-path', path: documentPath } }
  const docPath = normalized.value

  const segments = splitFieldPath(fieldPath)
  if (!segments) return { ok: false, error: { code: 'invalid-input', message: 'Invalid field path.' } }

  const entryRes = await readEntry(provider, documentPath, entryId)
  if (!entryRes.ok) return entryRes
  const core = currentCore()
  const entryParsed = core.parseDocument(entryRes.value, documentPath)
  if (entryParsed.diagnostics.some(d => d.severity === 'error')) {
    return { ok: false, error: { code: 'invalid-source', message: 'The history entry has invalid frontmatter.' } }
  }
  const entryPath = typedFieldPath(entryParsed.data, segments)
  const entryField = core.getFieldValue(entryParsed.data, entryPath)

  const curRes = await readText(provider, docPath)
  if (!curRes.ok) return curRes
  const curSource = curRes.value.text

  const parsed = core.parseDocument(curSource, documentPath)
  if (parsed.diagnostics.some(d => d.severity === 'error')) {
    return { ok: false, error: { code: 'invalid-source', message: 'The current document has invalid frontmatter.' } }
  }
  const path = 'value' in entryField ? entryPath : typedFieldPath(parsed.data, segments)
  if (!('value' in entryField) && !('value' in core.getFieldValue(parsed.data, path))) {
    return { ok: false, error: { code: 'not-found', message: 'The field could not be restored.' } }
  }
  const edit = core.setFieldValue(curSource, path, 'value' in entryField ? { value: entryField.value } : { remove: true })
  if (edit.error || core.parseDocument(edit.source, documentPath).diagnostics.some(d => d.severity === 'error')) {
    return { ok: false, error: { code: 'invalid-source', message: edit.error ?? 'The restored field would make the document invalid.' } }
  }

  return commit(provider, docPath, curRes.value, entryId, edit.source, currentVersionTag)
}

/** Restore selected word-level text changes from the compare view (body only). */
export async function restoreTextChanges(
  provider: StorageProvider,
  documentPath: string,
  entryId: string,
  selectedChangeIndexes: number[],
  { currentVersionTag }: { currentVersionTag?: string } = {},
): Promise<any> {
  const normalized = normalizePath(documentPath)
  if (!normalized.ok) return { ok: false, error: { code: 'invalid-path', path: documentPath } }
  const docPath = normalized.value

  const curRes = await readText(provider, docPath)
  if (!curRes.ok) return curRes
  const curSource = curRes.value.text

  const entryRes = await readEntry(provider, documentPath, entryId)
  if (!entryRes.ok) return entryRes

  const compareResult = await compareEntries(provider, documentPath, entryId, 'current', curSource)
  // compareEntries throws on read errors, so if it returns, it succeeded

  const textChanges = compareResult.text
  const selected = new Set(selectedChangeIndexes)
  const rebuilt: string[] = []
  for (let i = 0; i < textChanges.length; i++) {
    const change = textChanges[i]
    if (change.kind === 'equal') {
      rebuilt.push(change.value)
    } else if (change.kind === 'added') {
      // Text the entry does not have: restoring the change removes it.
      if (!selected.has(i)) rebuilt.push(change.value)
    } else if (change.kind === 'removed') {
      // Text the entry has and the current text lost: restoring brings it back.
      if (selected.has(i)) rebuilt.push(change.value)
    }
  }
  const newBody = rebuilt.join('')

  // The body as compareEntries saw it; without frontmatter that is the whole source.
  const oldBody = currentCore().parseDocument(curSource, documentPath).body
  const newSource = curSource.slice(0, curSource.length - oldBody.length) + newBody

  return commit(provider, docPath, curRes.value, entryId, newSource, currentVersionTag)
}
