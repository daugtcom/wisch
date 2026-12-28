/**
 * Rename, duplicate and delete for workspace profiles, themes and layouts.
 * Profiles and layouts are one file each; a theme is its whole folder
 * (`themes/<id>/theme.json` plus logo and fonts).
 */
import { builtinLayoutIds, builtinLayoutSource, type BuiltinLayoutId } from '../core-wasm'
import { renameEntity } from '../core-wasm/move'
import type { StorageEntry, StorageProvider, VersionTag } from '../storage'
import { isBuiltinTheme } from '../core-wasm'
import { isRecord, serializeJson } from './brand/json'
import { isValidId, layoutPath, profilePath, sanitizeId, themePath } from './brand/paths'

export type BrandKind = 'profile' | 'theme' | 'layout'

export type BrandActionError =
  | 'invalid-name'
  | 'builtin-name'
  | 'target-exists'
  | 'not-found'
  | 'no-free-id'
  | 'partial'
  | (string & {})

export type BrandActionResult =
  | { ok: true; id: string }
  | { ok: false; error: BrandActionError }

const ID_MAX_LENGTH = 64

/** The path a new item of `kind` with `id` would be written to, or null if the id is not usable. */
export function brandPath(kind: BrandKind, id: string): string | null {
  return kind === 'profile' ? profilePath(id) : kind === 'theme' ? themePath(id) : layoutPath(id)
}

export function isBuiltinName(kind: BrandKind, id: string): boolean {
  if (kind === 'theme') return isBuiltinTheme(id)
  if (kind === 'layout') return builtinLayoutIds().includes(id as BuiltinLayoutId)
  return false
}

/** Every file or folder that would make `id` unavailable for a new item of `kind`. */
export function isTaken(kind: BrandKind, id: string, entries: readonly StorageEntry[]): boolean {
  if (isBuiltinName(kind, id)) return true
  if (kind === 'theme') {
    // An empty leftover folder does not block the id; any file in it does.
    const root = `themes/${id}`
    return entries.some(entry => entry.kind === 'file' && (entry.path === root || entry.path.startsWith(`${root}/`)))
  }
  const path = kind === 'profile' ? `profiles/${id}.json` : `layouts/${id}.typ`
  return entries.some(entry => entry.path === path)
}

/** `<id>-copy`, then `<id>-copy-2`, `<id>-copy-3` … the first id that `taken` does not reject. */
export function copyId(id: string, taken: (candidate: string) => boolean, fallback: string): string | null {
  const base = sanitizeId(id) || fallback
  for (let attempt = 1; attempt < 1000; attempt++) {
    const suffix = attempt === 1 ? '-copy' : `-copy-${attempt}`
    const candidate = `${base.slice(0, ID_MAX_LENGTH - suffix.length).replace(/-+$/, '')}${suffix}`
    if (isValidId(candidate) && !taken(candidate)) return candidate
  }
  return null
}

function sourcePaths(kind: BrandKind, id: string, entries: readonly StorageEntry[]): string[] {
  if (kind === 'theme') {
    const prefix = `themes/${id}/`
    return entries
      .filter(entry => entry.kind === 'file' && entry.path.startsWith(prefix))
      .map(entry => entry.path)
      // theme.json first: once it exists the copy is a theme, and once it is gone the original is not.
      .sort((a, b) => (a === `${prefix}theme.json` ? -1 : b === `${prefix}theme.json` ? 1 : a.localeCompare(b)))
  }
  const path = kind === 'profile' ? `profiles/${id}.json` : `layouts/${id}.typ`
  return entries.some(entry => entry.kind === 'file' && entry.path === path) ? [path] : []
}

/** Folders inside (and including) a theme folder, deepest first. */
function themeDirectories(id: string, entries: readonly StorageEntry[]): string[] {
  const root = `themes/${id}`
  const folders = new Set<string>([root])
  for (const entry of entries) {
    if (!entry.path.startsWith(`${root}/`)) continue
    const segments = entry.path.split('/')
    if (entry.kind === 'file') segments.pop()
    for (let length = 2; length <= segments.length; length++) folders.add(segments.slice(0, length).join('/'))
  }
  return [...folders].sort((a, b) => b.split('/').length - a.split('/').length)
}

async function removeEmptyThemeFolders(provider: StorageProvider, id: string, entries: readonly StorageEntry[]) {
  if (!provider.deleteDirectory) return
  for (const folder of themeDirectories(id, entries)) {
    await provider.deleteDirectory(folder).catch(() => undefined)
  }
}

function renamedThemeName(bytes: Uint8Array): Uint8Array {
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes))
    if (!isRecord(parsed) || typeof parsed.name !== 'string' || !parsed.name.trim()) return bytes
    return new TextEncoder().encode(serializeJson({ ...parsed, name: `${parsed.name} copy` }))
  } catch {
    return bytes
  }
}

/**
 * Copies an item to the first free `<id>-copy…` id and returns that id. Never
 * overwrites: every write is create-only, and a partly written copy is removed.
 */
export async function duplicateBrandItem(provider: StorageProvider, kind: BrandKind, id: string): Promise<BrandActionResult> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const listed = await provider.list()
    if (!listed.ok) return { ok: false, error: listed.error.code }
    const entries = listed.value
    const sources = sourcePaths(kind, id, entries)
    if (sources.length === 0) return { ok: false, error: 'not-found' }
    const target = copyId(id, candidate => isTaken(kind, candidate, entries), kind)
    if (!target) return { ok: false, error: 'no-free-id' }

    const files: { path: string; bytes: Uint8Array }[] = []
    for (const source of sources) {
      const read = await provider.read(source)
      if (!read.ok) return { ok: false, error: read.error.code }
      const path = kind === 'theme'
        ? `themes/${target}/${source.slice(`themes/${id}/`.length)}`
        : brandPath(kind, target)!
      const bytes = kind === 'theme' && source === `themes/${id}/theme.json` ? renamedThemeName(read.value.bytes) : read.value.bytes
      files.push({ path, bytes })
    }

    const written: { path: string; tag: VersionTag }[] = []
    let conflict = false
    for (const file of files) {
      const result = await provider.write(file.path, file.bytes, null)
      if (result.ok) {
        written.push({ path: file.path, tag: result.value })
        continue
      }
      // Undo only what this copy created, then try the next free id on a race.
      for (const done of written.reverse()) await provider.delete(done.path, done.tag)
      if (kind === 'theme') {
        const after = await provider.list()
        if (after.ok) await removeEmptyThemeFolders(provider, target, after.value.filter(entry => entry.kind === 'directory'))
      }
      if (result.error.code !== 'conflict') return { ok: false, error: result.error.code }
      conflict = true
      break
    }
    if (!conflict) return { ok: true, id: target }
  }
  return { ok: false, error: 'no-free-id' }
}

/**
 * Copies a built-in layout to `layouts/<id>-copy.typ` (or the next free
 * `-copy-N`), so it can be edited. Built-in ids stay reserved for the originals.
 */
export async function copyBuiltinLayout(provider: StorageProvider, id: BuiltinLayoutId): Promise<BrandActionResult> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const listed = await provider.list()
    if (!listed.ok) return { ok: false, error: listed.error.code }
    const target = copyId(id, candidate => isTaken('layout', candidate, listed.value), 'layout')
    if (!target) return { ok: false, error: 'no-free-id' }
    const result = await provider.write(layoutPath(target)!, new TextEncoder().encode(builtinLayoutSource(id)!), null)
    if (result.ok) return { ok: true, id: target }
    if (result.error.code !== 'conflict') return { ok: false, error: result.error.code }
  }
  return { ok: false, error: 'no-free-id' }
}

/** Gives an item a new id and updates documents and `wisch.json` that use the old one. */
export async function renameBrandItem(provider: StorageProvider, kind: BrandKind, id: string, nextId: string): Promise<BrandActionResult> {
  if (!brandPath(kind, nextId)) return { ok: false, error: 'invalid-name' }
  if (nextId === id) return { ok: true, id }
  if (isBuiltinName(kind, nextId)) return { ok: false, error: 'builtin-name' }
  const listed = await provider.list()
  if (!listed.ok) return { ok: false, error: listed.error.code }
  if (isTaken(kind, nextId, listed.value)) return { ok: false, error: 'target-exists' }
  const renamed = await renameEntity(provider, kind, id, nextId, { updateReferences: true })
  if (!renamed.ok) return { ok: false, error: renamed.error.code }
  if (kind === 'theme') await removeEmptyThemeFolders(provider, id, listed.value)
  return { ok: true, id: nextId }
}

/**
 * Deletes an item: one file, or the whole theme folder. Documents and
 * `wisch.json` that use it are left as they are and report a missing reference.
 */
export async function deleteBrandItem(provider: StorageProvider, kind: BrandKind, id: string): Promise<BrandActionResult> {
  const listed = await provider.list()
  if (!listed.ok) return { ok: false, error: listed.error.code }
  const sources = sourcePaths(kind, id, listed.value)
  if (sources.length === 0) return { ok: false, error: 'not-found' }
  let deleted = 0
  for (const source of sources) {
    const result = await provider.delete(source)
    if (!result.ok && result.error.code !== 'not-found') {
      return { ok: false, error: deleted === 0 ? result.error.code : 'partial' }
    }
    deleted++
  }
  if (kind === 'theme') await removeEmptyThemeFolders(provider, id, listed.value)
  return { ok: true, id }
}
