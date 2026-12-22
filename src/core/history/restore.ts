import { stringify as stringifyYaml } from 'yaml'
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

function isArrayIndex(segment: string): boolean {
  return /^(0|[1-9]\d*)$/.test(segment)
}

function splitFieldPath(fieldPath: string): string[] | null {
  if (!fieldPath) return null
  const segments = fieldPath.split('.')
  if (segments.some(segment => segment.length === 0)) return null
  if (segments.some(segment => segment === '__proto__' || segment === 'constructor' || segment === 'prototype')) return null
  return segments
}

/** Finds a nested value by dotted path. Array segments address items by index. */
function findAtPath(data: unknown, segments: string[]): { found: boolean; value?: unknown } {
  let current: unknown = data
  for (const segment of segments) {
    if (Array.isArray(current)) {
      if (!isArrayIndex(segment)) return { found: false }
      const index = Number(segment)
      if (index >= current.length) return { found: false }
      current = current[index]
    } else if (current !== null && typeof current === 'object') {
      if (!Object.prototype.hasOwnProperty.call(current, segment)) return { found: false }
      current = (current as Record<string, unknown>)[segment]
    } else {
      return { found: false }
    }
  }
  return { found: current !== undefined, value: current }
}

function setAtPath(root: Record<string, unknown>, segments: string[], value: unknown): boolean {
  let current: unknown = root
  for (let i = 0; i < segments.length - 1; i++) {
    const segment = segments[i]
    if (Array.isArray(current)) {
      if (!isArrayIndex(segment)) return false
      const index = Number(segment)
      if (index >= current.length) return false
      current = current[index]
    } else if (current !== null && typeof current === 'object') {
      const record = current as Record<string, unknown>
      let next = record[segment]
      if (next === undefined || next === null || typeof next !== 'object') {
        next = isArrayIndex(segments[i + 1]) ? [] : {}
        record[segment] = next
      }
      current = next
    } else {
      return false
    }
  }
  const last = segments[segments.length - 1]
  if (Array.isArray(current)) {
    if (!isArrayIndex(last)) return false
    const index = Number(last)
    if (index > current.length) return false
    current[index] = value
    return true
  }
  if (current !== null && typeof current === 'object') {
    (current as Record<string, unknown>)[last] = value
    return true
  }
  return false
}

function removeAtPath(root: Record<string, unknown>, segments: string[]): boolean {
  let current: unknown = root
  for (let i = 0; i < segments.length - 1; i++) {
    const segment = segments[i]
    if (Array.isArray(current)) {
      if (!isArrayIndex(segment)) return false
      const index = Number(segment)
      if (index >= current.length) return false
      current = current[index]
    } else if (current !== null && typeof current === 'object' && Object.prototype.hasOwnProperty.call(current, segment)) {
      current = (current as Record<string, unknown>)[segment]
    } else {
      return false
    }
  }
  const last = segments[segments.length - 1]
  if (Array.isArray(current)) {
    if (!isArrayIndex(last)) return false
    const index = Number(last)
    if (index >= current.length) return false
    current.splice(index, 1)
    return true
  }
  if (current !== null && typeof current === 'object' && Object.prototype.hasOwnProperty.call(current, last)) {
    delete (current as Record<string, unknown>)[last]
    return true
  }
  return false
}

function cloneData(data: Record<string, unknown>): Record<string, unknown> {
  try {
    return structuredClone(data)
  } catch {
    return JSON.parse(JSON.stringify(data)) as Record<string, unknown>
  }
}

/** Rewrites only the frontmatter block after mutating its parsed data; the body stays byte-identical. */
function rewriteFrontmatter(
  source: string,
  filename: string,
  mutate: (data: Record<string, unknown>) => boolean,
): { ok: true; source: string } | { ok: false; error: { code: string; message: string } } {
  const parsed = parseDocument(source, filename)
  if (parsed.diagnostics.some(d => d.severity === 'error')) {
    return { ok: false, error: { code: 'invalid-source', message: 'The current document has invalid frontmatter.' } }
  }
  const data = cloneData(parsed.data as Record<string, unknown>)
  if (!mutate(data)) {
    return { ok: false, error: { code: 'not-found', message: 'The field could not be restored.' } }
  }
  const newline = source.includes('\r\n') ? '\r\n' : '\n'
  const lines = source.split('\n')
  let body = source
  if (lines.length > 0 && lines[0].trim() === '---') {
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].trim() === '---') {
        body = lines.slice(i + 1).join('\n')
        break
      }
    }
  }
  const yamlText = stringifyYaml(data, { lineWidth: 0 }).replace(/\r?\n/g, newline)
  const frontmatter = yamlText.endsWith('\n') ? yamlText : yamlText + newline
  const newSource = `---${newline}${frontmatter}---${newline}${body}`
  const check = parseDocument(newSource, filename)
  if (check.diagnostics.some(d => d.severity === 'error')) {
    return { ok: false, error: { code: 'invalid-source', message: 'The restored field would make the document invalid.' } }
  }
  return { ok: true, source: newSource }
}

/**
 * Restore one field (dotted path) from the entry source's frontmatter into the
 * current source. Scalar replacements keep comments and other bytes untouched;
 * structural changes (arrays, removals) rewrite just the frontmatter block.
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
  const entrySource = entryRes.value

  const entryParsed = parseDocument(entrySource, documentPath)
  const entryField = findAtPath(entryParsed.data, segments)

  const curRes = await readCurrentSource(provider, docPath)
  if (!curRes.ok) return curRes
  const curSource = curRes.value.text
  const curVersionTag = curRes.value.versionTag

  const structural = !entryField.found || segments.some(isArrayIndex)
  let newSource: string
  if (!structural) {
    const setRes = setFrontmatterField(curSource, documentPath, fieldPath, entryField.value)
    if (!setRes.ok) return { ok: false, error: setRes.error }
    newSource = setRes.source
  } else {
    const value = entryField.value
    const rewritten = entryField.found
      ? rewriteFrontmatter(curSource, documentPath, data => setAtPath(data, segments, value))
      : rewriteFrontmatter(curSource, documentPath, data => removeAtPath(data, segments))
    if (!rewritten.ok) return rewritten
    newSource = rewritten.source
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
      // Text the entry does not have: restoring the change removes it.
      if (!selected.has(i)) rebuilt.push(change.value)
    } else if (change.kind === 'removed') {
      // Text the entry has and the current text lost: restoring brings it back.
      if (selected.has(i)) rebuilt.push(change.value)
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
