/**
 * Pure path and file-name helpers for the Brand area. Every path that the
 * brand editors write is built here and normalized, so a write can only land
 * inside the workspace: `profiles/<id>.json`, `themes/<id>/...` and
 * `layouts/<id>.typ`.
 */
import { normalizePath } from '../../core/storage'

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/
const ID_MAX_LENGTH = 64

/** Turns free text into a workspace id: lowercase letters, digits, hyphens, underscores. */
export function sanitizeId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-+/g, '-')
    .slice(0, ID_MAX_LENGTH)
    .replace(/-+$/g, '')
}

export function isValidId(id: string): boolean {
  return id.length > 0 && id.length <= ID_MAX_LENGTH && ID_PATTERN.test(id)
}

/** Joins path segments and normalizes them; refuses paths outside the workspace or in ignored folders. */
export function workspacePath(segments: readonly string[]): string | null {
  const result = normalizePath(segments.join('/'))
  if (!result.ok) return null
  if (result.value.split('/').some(segment => segment.startsWith('.') || segment === 'node_modules')) {
    return null
  }
  return result.value
}

export function profilePath(id: string): string | null {
  return isValidId(id) ? workspacePath(['profiles', `${id}.json`]) : null
}

export function themePath(id: string): string | null {
  return isValidId(id) ? workspacePath(['themes', id, 'theme.json']) : null
}

export function layoutPath(id: string): string | null {
  return isValidId(id) ? workspacePath(['layouts', `${id}.typ`]) : null
}

/** A single safe file name: no folders, no leading dots, spaces become hyphens. */
export function sanitizeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? ''
  return base
    .trim()
    .replace(/[^A-Za-z0-9._ -]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+/, '')
    .replace(/-+(?=\.[^.]+$)/, '')
}

export interface UploadTarget {
  /** Workspace-relative path the bytes are written to. */
  path: string
  /** Path relative to the theme folder, as stored in `theme.json`. */
  relative: string
}

export type UploadPathResult =
  | ({ ok: true } & UploadTarget)
  | { ok: false; message: string }

/** `themes/<id>/fonts/<file>.ttf|otf` for a font uploaded to the theme. */
export function themeFontUploadPath(themeId: string, fileName: string): UploadPathResult {
  if (!isValidId(themeId)) return { ok: false, message: 'The theme id is not valid.' }
  const safe = sanitizeFileName(fileName)
  if (!/\.(ttf|otf)$/i.test(safe)) return { ok: false, message: 'Font files must be .ttf or .otf.' }
  const relative = `fonts/${safe}`
  const path = workspacePath(['themes', themeId, relative])
  if (!path) return { ok: false, message: 'The font path is not valid.' }
  return { ok: true, path, relative }
}

/** `themes/<id>/logo.svg|png|jpg|jpeg` for an image uploaded as the theme logo. */
export function themeLogoUploadPath(themeId: string, fileName: string): UploadPathResult {
  if (!isValidId(themeId)) return { ok: false, message: 'The theme id is not valid.' }
  const safe = sanitizeFileName(fileName)
  const match = /\.(svg|png|jpe?g)$/i.exec(safe)
  if (!match) return { ok: false, message: 'The logo must be an .svg, .png, .jpg or .jpeg image.' }
  const extension = match[1].toLowerCase().replace('jpeg', 'jpg')
  const relative = `logo.${extension}`
  const path = workspacePath(['themes', themeId, relative])
  if (!path) return { ok: false, message: 'The logo path is not valid.' }
  return { ok: true, path, relative }
}
