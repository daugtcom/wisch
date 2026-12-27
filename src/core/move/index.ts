import type { Diagnostic } from '../diagnostics/types'
import { currentCore } from '../../core-wasm'
import { renameDocumentHistory } from '../history'
import {
  normalizePath,
  readText,
  writeText,
} from '../storage/provider'
import type {
  StorageEntry,
  StorageError,
  StorageProvider,
  VersionTag,
} from '../storage/provider'
import { classifyFile } from '../../core-wasm/workspace'
import {
  applyReplacements,
  findLinkOccurrences,
  findMediaOccurrences,
} from './markdown'
import {
  basename,
  dirname,
  encodeRelativePath,
  joinRelative,
  relativePath,
  resolveTarget,
  type ResolvedTarget,
} from './paths'

export type EntityKind = 'profile' | 'theme' | 'layout' | 'template'

export interface MoveError {
  code: string
  path?: string
  message?: string
}

export type MoveResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: MoveError }

export interface RenameOptions {
  /** Update frontmatter fields and `wisch.json` values that point at the old name. */
  updateReferences?: boolean
}

export interface RenameValue {
  /** Workspace paths that were created, rewritten or removed. */
  changed: string[]
  diagnostics: Diagnostic[]
}

export interface MoveDocumentOptions {
  /** Refuse a move if the document has changed since the user confirmed it. */
  expectedVersionTag?: VersionTag
  /** Move media used only by this document to the document's new folder layout. */
  moveOwnMedia?: boolean
  /** Rewrite Markdown links in other documents that point to the moved document. */
  updateReferences?: boolean
}

export interface MoveDocumentValue {
  /** Workspace paths that were created, rewritten or removed. */
  changed: string[]
  diagnostics: Diagnostic[]
  /** Single-use media left in place because `moveOwnMedia` was false. */
  movableMedia?: string[]
}

function fail(error: MoveError): { ok: false; error: MoveError } {
  return { ok: false, error }
}

function failFromStorage(error: StorageError): { ok: false; error: MoveError } {
  const result: MoveError = { code: error.code }
  if ('path' in error) result.path = error.path
  return { ok: false, error: result }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/* -------------------------------------------------------------------------- */
/* Entity renaming                                                            */
/* -------------------------------------------------------------------------- */

function isValidEntityName(kind: EntityKind, name: string): boolean {
  if (typeof name !== 'string' || name.length === 0) return false
  if (name.includes('\\') || name.includes('\0')) return false
  if (name.startsWith('/') || name.startsWith('.')) return false
  const segments = name.split('/')
  if (segments.some(segment => segment.length === 0 || segment === '.' || segment === '..' || segment.startsWith('.'))) {
    return false
  }
  if (kind === 'template') return true
  return !name.includes('/')
}

function entityPath(kind: EntityKind, name: string): string {
  switch (kind) {
    case 'profile':
      return `profiles/${name}.json`
    case 'theme':
      return `themes/${name}`
    case 'layout':
      return `layouts/${name}.typ`
    case 'template':
      return `templates/${name}.md`
  }
}

function entitySourcePaths(kind: EntityKind, name: string, files: readonly StorageEntry[]): string[] {
  if (kind === 'theme') {
    const prefix = `themes/${name}/`
    return files
      .filter((entry): entry is Extract<StorageEntry, { kind: 'file' }> =>
        entry.kind === 'file' && entry.path.startsWith(prefix))
      .map(entry => entry.path)
      .sort((a, b) => a.localeCompare(b))
  }
  const path = entityPath(kind, name)
  return files.some(entry => entry.kind === 'file' && entry.path === path) ? [path] : []
}

/** Target path for one moved source file (handles theme folders with nested files). */
function renamedPath(kind: EntityKind, oldName: string, newName: string, oldPath: string): string {
  if (kind === 'theme') {
    return `themes/${newName}/${oldPath.slice(`themes/${oldName}/`.length)}`
  }
  return entityPath(kind, newName)
}

function targetPathExists(entries: readonly StorageEntry[], kind: EntityKind, targetRoot: string): boolean {
  return entries.some(entry => {
    if (entry.path.startsWith(`${targetRoot}/`)) return true
    // A file where a parent folder of the target should be also blocks the target.
    if (entry.kind === 'file' && targetRoot.startsWith(`${entry.path}/`)) return true
    // An empty leftover theme folder does not block writing files into it.
    if (kind === 'theme') return entry.kind === 'file' && entry.path === targetRoot
    return entry.path === targetRoot
  })
}

/**
 * Renames one workspace entity and, unless disabled, updates every reference
 * to it in document frontmatter and `wisch.json`.
 *
 * Only the matching field values change; all other bytes stay identical.
 */
export async function renameEntity(
  provider: StorageProvider,
  kind: EntityKind,
  oldName: string,
  newName: string,
  options: RenameOptions = {},
): Promise<MoveResult<RenameValue>> {
  try {
    const updateReferences = options.updateReferences ?? true
    if (!isValidEntityName(kind, oldName)) {
      return fail({ code: 'invalid-name', message: `Invalid ${kind} name '${oldName}'.` })
    }
    if (!isValidEntityName(kind, newName)) {
      return fail({ code: 'invalid-name', message: `Invalid ${kind} name '${newName}'.` })
    }

    const listed = await provider.list()
    if (!listed.ok) return failFromStorage(listed.error)
    const entries = listed.value
    const files = entries.filter((entry): entry is Extract<StorageEntry, { kind: 'file' }> => entry.kind === 'file')

    const oldPaths = entitySourcePaths(kind, oldName, entries)
    if (oldPaths.length === 0) {
      const missing = kind === 'theme' ? `themes/${oldName}/theme.json` : entityPath(kind, oldName)
      return fail({ code: 'not-found', path: missing })
    }

    const targetRoot = entityPath(kind, newName)
    if (targetPathExists(entries, kind, targetRoot)) {
      return fail({ code: 'target-exists', path: targetRoot })
    }

    // Read every source before changing anything, keeping tags for the deletes.
    const moves: { from: string; to: string; bytes: Uint8Array; versionTag: VersionTag }[] = []
    for (const oldPath of oldPaths) {
      const read = await provider.read(oldPath)
      if (!read.ok) return failFromStorage(read.error)
      moves.push({
        from: oldPath,
        to: renamedPath(kind, oldName, newName, oldPath),
        bytes: read.value.bytes,
        versionTag: read.value.versionTag,
      })
    }

    const changed = new Set<string>()

    // Create new paths first, then remove the old ones with the tags read above.
    for (const move of moves) {
      const written = await provider.write(move.to, move.bytes, null)
      if (!written.ok) {
        if (written.error.code === 'conflict') {
          return fail({ code: 'target-exists', path: move.to })
        }
        return failFromStorage(written.error)
      }
      changed.add(move.from)
      changed.add(move.to)
    }
    for (const move of moves) {
      const deleted = await provider.delete(move.from, move.versionTag)
      if (!deleted.ok) return failFromStorage(deleted.error)
    }

    if (updateReferences) {
      const movedFrom = new Set(moves.map(move => move.from))
      const markdownFiles = files.filter(entry => {
        if (movedFrom.has(entry.path)) return false
        const classification = classifyFile(entry.path)
        return classification.kind === 'document' || classification.kind === 'template'
      })

      for (const file of markdownFiles) {
        const read = await readText(provider, file.path)
        if (!read.ok) {
          if (read.error.code === 'not-found') continue
          return failFromStorage(read.error)
        }
        const source = read.value.text
        const core = currentCore()
        const parsed = core.parseDocument(source, file.path)
        if (parsed.data[kind] !== oldName) continue
        const edit = core.setFieldValue(source, [kind], { value: newName })
        if (!edit.changed) continue
        const written = await writeText(provider, file.path, edit.source, read.value.versionTag)
        if (!written.ok) return failFromStorage(written.error)
        changed.add(file.path)
      }

      if (kind !== 'template') {
        const read = await readText(provider, 'wisch.json')
        if (!read.ok && read.error.code !== 'not-found') return failFromStorage(read.error)
        if (read.ok) {
          const next = replaceJsonStringField(read.value.text, kind, oldName, newName)
          if (next !== null) {
            const written = await writeText(provider, 'wisch.json', next, read.value.versionTag)
            if (!written.ok) return failFromStorage(written.error)
            changed.add('wisch.json')
          }
        }
      }
    }

    return { ok: true, value: { changed: [...changed], diagnostics: [] } }
  } catch (error) {
    return fail({
      code: 'internal',
      message: error instanceof Error ? error.message : String(error),
    })
  }
}

/**
 * Replaces one top-level JSON string field's value bytes without touching any
 * other byte of the file. Returns null when the file does not reference `oldValue`.
 */
function replaceJsonStringField(
  text: string,
  field: string,
  oldValue: string,
  newValue: string,
): string | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (!isPlainObject(parsed) || parsed[field] !== oldValue) return null

  const spans = topLevelJsonStringSpans(text).get(field) ?? []
  const matching = spans.filter(span => span.value === oldValue)
  if (matching.length === 0) return null

  let out = text
  for (const span of matching.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, span.start) + JSON.stringify(newValue) + out.slice(span.end)
  }
  return out
}

interface JsonScanNode {
  start: number
  end: number
  value: string
}

function scanJsonString(text: string, start: number): JsonScanNode | null {
  if (text[start] !== '"') return null
  let i = start + 1
  while (i < text.length) {
    const char = text[i]
    if (char === '\\') {
      i += 2
      continue
    }
    if (char === '"') {
      const end = i + 1
      try {
        const value = JSON.parse(text.slice(start, end)) as unknown
        if (typeof value !== 'string') return null
        return { start, end, value }
      } catch {
        return null
      }
    }
    i++
  }
  return null
}

function skipJsonValue(text: string, start: number): number {
  let i = start
  let depth = 0
  while (i < text.length) {
    const char = text[i]
    if (char === '"') {
      const span = scanJsonString(text, i)
      if (!span) return text.length
      i = span.end
      continue
    }
    if (char === '{' || char === '[') {
      depth++
    } else if (char === '}' || char === ']') {
      if (depth === 0) return i
      depth--
    } else if (char === ',' && depth === 0) {
      return i
    }
    i++
  }
  return i
}

/** Finds top-level object fields whose values are JSON strings, with their exact byte spans. */
function topLevelJsonStringSpans(text: string): Map<string, JsonScanNode[]> {
  const result = new Map<string, JsonScanNode[]>()
  let i = 0
  const skipWhitespace = () => {
    while (i < text.length && /\s/.test(text[i])) i++
  }

  skipWhitespace()
  if (text[i] !== '{') return result
  i++
  skipWhitespace()
  if (text[i] === '}') return result

  while (i < text.length) {
    skipWhitespace()
    const key = scanJsonString(text, i)
    if (!key) break
    i = key.end
    skipWhitespace()
    if (text[i] !== ':') break
    i++
    skipWhitespace()
    if (text[i] === '"') {
      const value = scanJsonString(text, i)
      if (!value) break
      const list = result.get(key.value) ?? []
      list.push(value)
      result.set(key.value, list)
      i = value.end
    } else {
      i = skipJsonValue(text, i)
    }
    skipWhitespace()
    if (text[i] === ',') {
      i++
      continue
    }
    break
  }
  return result
}

/* -------------------------------------------------------------------------- */
/* Document moving                                                            */
/* -------------------------------------------------------------------------- */

interface OtherMarkdown {
  path: string
  kind: 'document' | 'template'
  source: string
  body: string
  bodyOffset: number
  versionTag: VersionTag
}

/**
 * Moves one document, keeping its history, rewriting its relative media paths
 * and (unless disabled) updating links to it in other documents.
 *
 * Media referenced only by this document can move with it (`moveOwnMedia`) or
 * be reported in `movableMedia`. Never throws.
 */
export async function moveDocument(
  provider: StorageProvider,
  fromPath: string,
  toPath: string,
  options: MoveDocumentOptions = {},
): Promise<MoveResult<MoveDocumentValue>> {
  try {
    const moveOwnMedia = options.moveOwnMedia ?? true
    const updateReferences = options.updateReferences ?? true

    const normalizedFrom = normalizePath(fromPath)
    if (!normalizedFrom.ok) return failFromStorage(normalizedFrom.error)
    const normalizedTo = normalizePath(toPath)
    if (!normalizedTo.ok) return failFromStorage(normalizedTo.error)
    const from = normalizedFrom.value
    const to = normalizedTo.value

    const listed = await provider.list()
    if (!listed.ok) return failFromStorage(listed.error)
    const entries = listed.value
    const fileEntries = entries.filter((entry): entry is Extract<StorageEntry, { kind: 'file' }> =>
      entry.kind === 'file')
    const fileSet = new Set(fileEntries.map(entry => entry.path))

    if (
      from === to ||
      entries.some(entry => entry.path === to || entry.path.startsWith(`${to}/`))
    ) {
      return fail({ code: 'target-exists', path: to })
    }

    const sourceRead = await provider.read(from)
    if (!sourceRead.ok) return failFromStorage(sourceRead.error)
    const sourceTag = sourceRead.value.versionTag
    if (options.expectedVersionTag !== undefined && options.expectedVersionTag !== sourceTag) {
      return fail({ code: 'conflict', path: from })
    }
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
    const sourceText = decoder.decode(sourceRead.value.bytes)

    const core = currentCore()
    const parsedSource = core.parseDocument(sourceText, from)
    const body = parsedSource.body
    const bodyOffset = sourceText.length - body.length
    const lineOffset = parsedSource.bodyStartLine - 1

    // Read every other Markdown file once: used for shared-media detection and
    // for link updates, with its version tag for conflict-safe writes.
    const otherDocs: OtherMarkdown[] = []
    const referencedElsewhere = new Set<string>()
    for (const entry of fileEntries) {
      if (entry.path === from) continue
      const classification = classifyFile(entry.path)
      if (classification.kind !== 'document' && classification.kind !== 'template') continue
      const read = await provider.read(entry.path)
      if (!read.ok) {
        if (read.error.code === 'not-found') continue
        return failFromStorage(read.error)
      }
      const text = decoder.decode(read.value.bytes)
      const parsed = core.parseDocument(text, entry.path)
      const docBody = parsed.body
      otherDocs.push({
        path: entry.path,
        kind: classification.kind,
        source: text,
        body: docBody,
        bodyOffset: text.length - docBody.length,
        versionTag: read.value.versionTag,
      })
      for (const occurrence of findMediaOccurrences(docBody)) {
        const target = resolveTarget(entry.path, occurrence.url)
        if (target) referencedElsewhere.add(target.workspacePath)
      }
    }

    const diagnostics: Diagnostic[] = []
    const mediaRefs: { url: string; start: number; end: number; target: ResolvedTarget }[] = []
    for (const occurrence of findMediaOccurrences(body)) {
      const target = resolveTarget(from, occurrence.url)
      // Remote URLs, absolute paths, fragments and invalid/escaping paths are skipped.
      if (!target) continue
      if (!fileSet.has(target.workspacePath)) {
        diagnostics.push({
          severity: 'error',
          code: 'missing-media',
          message: `Media "${occurrence.url}" is missing (looked for "${target.workspacePath}").`,
          source: 'media',
          location: { line: occurrence.line + lineOffset },
        })
        continue
      }
      mediaRefs.push({
        url: occurrence.url,
        start: occurrence.start,
        end: occurrence.end,
        target,
      })
    }

    const ownTargets: string[] = []
    for (const ref of mediaRefs) {
      const target = ref.target.workspacePath
      if (referencedElsewhere.has(target) || target === from) continue
      if (!ownTargets.includes(target)) ownTargets.push(target)
    }

    const mediaMoves: { from: string; to: string }[] = []
    const mediaFinal = new Map<string, string>()
    let movableMedia: string[] | undefined

    if (moveOwnMedia) {
      for (const target of ownTargets) {
        const relativeFromOldDir = relativePath(dirname(from), target)
        const candidate =
          joinRelative(dirname(to), relativeFromOldDir) ??
          joinRelative(dirname(to), basename(target))
        if (candidate === null) {
          return fail({ code: 'invalid-path', path: target })
        }
        if (candidate === target) {
          mediaFinal.set(target, target)
          continue
        }
        if (fileSet.has(candidate) || mediaMoves.some(move => move.to === candidate)) {
          return fail({ code: 'target-exists', path: candidate })
        }
        mediaMoves.push({ from: target, to: candidate })
        mediaFinal.set(target, candidate)
      }
    } else {
      movableMedia = [...ownTargets]
    }

    // Rewrite media destinations in the moved document's body.
    const bodyReplacements: { start: number; end: number; text: string }[] = []
    for (const ref of mediaRefs) {
      const target = ref.target.workspacePath
      const finalTarget = mediaFinal.get(target) ?? target
      const newRelative = relativePath(dirname(to), finalTarget)
      const newUrl = encodeRelativePath(newRelative, ref.target.encoded) + ref.target.suffix
      if (newUrl !== ref.url) {
        bodyReplacements.push({ start: ref.start, end: ref.end, text: newUrl })
      }
    }
    const newBody = applyReplacements(body, bodyReplacements)
    const newSource = sourceText.slice(0, bodyOffset) + newBody

    // Read media bytes and tags before writing anything.
    const preparedMediaMoves: {
      from: string
      to: string
      bytes: Uint8Array
      versionTag: VersionTag
    }[] = []
    for (const move of mediaMoves) {
      const read = await provider.read(move.from)
      if (!read.ok) return failFromStorage(read.error)
      preparedMediaMoves.push({
        ...move,
        bytes: read.value.bytes,
        versionTag: read.value.versionTag,
      })
    }

    const changed = new Set<string>()
    changed.add(from)
    changed.add(to)

    const writtenDoc = dirname(from) === dirname(to) && !moveOwnMedia
      ? await provider.write(to, sourceRead.value.bytes, null)
      : await writeText(provider, to, newSource, null)
    if (!writtenDoc.ok) {
      if (writtenDoc.error.code === 'conflict') {
        return fail({ code: 'target-exists', path: to })
      }
      return failFromStorage(writtenDoc.error)
    }
    const deletedDoc = await provider.delete(from, sourceTag)
    if (!deletedDoc.ok) return failFromStorage(deletedDoc.error)

    for (const move of preparedMediaMoves) {
      const written = await provider.write(move.to, move.bytes, null)
      if (!written.ok) {
        if (written.error.code === 'conflict') {
          return fail({ code: 'target-exists', path: move.to })
        }
        return failFromStorage(written.error)
      }
      const deleted = await provider.delete(move.from, move.versionTag)
      if (!deleted.ok) return failFromStorage(deleted.error)
      changed.add(move.from)
      changed.add(move.to)
    }

    if (updateReferences) {
      for (const doc of otherDocs) {
        if (doc.kind !== 'document') continue
        const replacements: { start: number; end: number; text: string }[] = []
        for (const occurrence of findLinkOccurrences(doc.body)) {
          const target = resolveTarget(doc.path, occurrence.url)
          if (!target || target.workspacePath !== from) continue
          const newRelative = relativePath(dirname(doc.path), to)
          const newUrl = encodeRelativePath(newRelative, target.encoded) + target.suffix
          if (newUrl !== occurrence.url) {
            replacements.push({
              start: doc.bodyOffset + occurrence.start,
              end: doc.bodyOffset + occurrence.end,
              text: newUrl,
            })
          }
        }
        if (replacements.length === 0) continue
        const updated = applyReplacements(doc.source, replacements)
        if (updated === doc.source) continue
        const written = await writeText(provider, doc.path, updated, doc.versionTag)
        if (!written.ok) return failFromStorage(written.error)
        changed.add(doc.path)
      }
    }

    const history = await renameDocumentHistory(provider, from, to)
    if (!history.ok) return failFromStorage(history.error)

    return {
      ok: true,
      value: {
        changed: [...changed],
        diagnostics,
        ...(movableMedia !== undefined ? { movableMedia } : {}),
      },
    }
  } catch (error) {
    return fail({
      code: 'internal',
      message: error instanceof Error ? error.message : String(error),
    })
  }
}
