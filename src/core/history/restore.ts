import { normalizePath, writeText } from '../storage/provider'
import type { StorageProvider } from '../storage/provider'
import { listEntries, readEntry, recordEntry } from './index'
import { parseDocument } from '../frontmatter'
import { compareEntries } from './compare'
import { setFrontmatterField } from '../agent-commands/edits'

function shortRestoredName(createdAt: string): string {
  const d = new Date(createdAt)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `Restored from ${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
}

async function readCurrentSource(provider: StorageProvider, docPath: string): Promise<any> {
  const result = await provider.read(docPath)
  if (!result.ok) return result
  const text = new TextDecoder().decode(result.value.bytes)
  return { ok: true, value: { text, versionTag: result.value.versionTag } }
}

async function findEntry(provider: StorageProvider, documentPath: string, entryId: string): Promise<any> {
  const listResult = await listEntries(provider, documentPath)
  if (!listResult.ok) return listResult
  const found = listResult.value.find(e => e.id === entryId)
  if (!found) return { ok: false, error: { code: 'not-found', path: documentPath } }
  return { ok: true, value: found }
}

function bodyStartOffset(source: string): number {
  const lines = source.split('\n')
  if (lines.length === 0 || lines[0].trim() !== '---') return source.length
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') {
      let off = 0
      for (let j = 0; j <= i; j++) off += lines[j].length + 1
      return off
    }
  }
  return source.length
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

  const curRes = await readCurrentSource(provider, docPath)
  if (!curRes.ok) return curRes
  const curVersionTag = curRes.value.versionTag

  const expectedVersionTag = options.currentVersionTag ?? curVersionTag

  const writeRes = await writeText(provider, docPath, source, expectedVersionTag)
  if (!writeRes.ok) {
    const err = writeRes.error
    if (err.code === 'conflict') return { ok: false, error: { code: 'stale', path: docPath, currentVersionTag: expectedVersionTag } }
    return { ok: false, error: err }
  }

  const entryMeta = await findEntry(provider, documentPath, entryId)
  if (!entryMeta.ok) return { ok: false, error: { code: 'not-found', path: docPath } }
  const name = shortRestoredName(entryMeta.value.createdAt)

  const recordRes = await recordEntry(provider, documentPath, source, {
    kind: 'named',
    name,
    now: options.now ?? new Date(),
  })
  if (!recordRes.ok) return recordRes
  return { ok: true, value: { source, entry: recordRes.value } }
}

/** Restore one field (dotted path) from the entry source's frontmatter into the current source. */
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

  const entryRes = await readEntry(provider, documentPath, entryId)
  if (!entryRes.ok) return entryRes
  const entrySource = entryRes.value

  const entryParsed = parseDocument(entrySource, documentPath)
  const entryData = entryParsed.data

  const curRes = await readCurrentSource(provider, docPath)
  if (!curRes.ok) return curRes
  const curSource = curRes.value.text
  const curVersionTag = curRes.value.versionTag

  let target: any = entryData
  let foundField = false
  for (const key of fieldPath.split('.')) {
    if (target && typeof target[key] !== 'undefined' && !Array.isArray(target[key])) {
      target = target[key]
      foundField = true
    } else {
      foundField = false
      break
    }
  }
  const fieldValue = foundField ? target : undefined

  let newSource = curSource
  if (fieldValue !== undefined) {
    const setRes = await setFrontmatterField(curSource, documentPath, fieldPath, fieldValue)
    if (!setRes.ok) return { ok: false, error: setRes.error }
    newSource = setRes.source
  } else {
    const topKey = fieldPath.split('.')[0]
    const lines = curSource.split('\n')
    const out = lines.filter((line: string) => {
      const m = line.match(/^[ \t]*([A-Za-z_][A-Za-z0-9_]*)\s*:/)
      return !(m && m[1] === topKey)
    })
    newSource = out.join('\n')
  }

  const writeRes = await writeText(provider, documentPath, newSource, currentVersionTag ?? curVersionTag)
  if (!writeRes.ok) {
    const err = writeRes.error
    if (err.code === 'conflict') return { ok: false, error: { code: 'stale', path: docPath, currentVersionTag } }
    return { ok: false, error: err }
  }

  const entryMeta = await findEntry(provider, documentPath, entryId)
  if (!entryMeta.ok) return { ok: false, error: { code: 'not-found', path: docPath } }
  const name = shortRestoredName(entryMeta.value.createdAt)

  const recordRes = await recordEntry(provider, documentPath, newSource, {
    kind: 'named',
    name,
    now: new Date(),
  })
  if (!recordRes.ok) return recordRes
  return { ok: true, value: { source: newSource, entry: recordRes.value } }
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

  const curRes = await readCurrentSource(provider, docPath)
  if (!curRes.ok) return curRes
  const curSource = curRes.value.text
  const curVersionTag = curRes.value.versionTag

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
      if (selected.has(i)) rebuilt.push(change.value)
    } else if (change.kind === 'removed') {
      if (!selected.has(i)) rebuilt.push(change.value)
    }
  }
  const newBody = rebuilt.join('')

  const frontEnd = bodyStartOffset(curSource)
  const newSource = curSource.slice(0, frontEnd) + newBody

  const writeRes = await writeText(provider, documentPath, newSource, currentVersionTag ?? curVersionTag)
  if (!writeRes.ok) {
    const err = writeRes.error
    if (err.code === 'conflict') return { ok: false, error: { code: 'stale', path: docPath, currentVersionTag } }
    return { ok: false, error: err }
  }

  const entryMeta = await findEntry(provider, documentPath, entryId)
  if (!entryMeta.ok) return { ok: false, error: { code: 'not-found', path: docPath } }
  const name = shortRestoredName(entryMeta.value.createdAt)

  const recordRes = await recordEntry(provider, documentPath, newSource, {
    kind: 'named',
    name,
    now: new Date(),
  })
  if (!recordRes.ok) return recordRes
  return { ok: true, value: { source: newSource, entry: recordRes.value } }
}
