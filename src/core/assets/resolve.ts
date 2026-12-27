import type { Definition, Image, ImageReference, Root } from 'mdast'
import remarkDirective from 'remark-directive'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import type { Diagnostic } from '../diagnostics/types'
import { normalizePath } from '../storage/provider'
import type { StorageError, StorageProvider } from '../storage/provider'
import { typstString } from '../../core-wasm'

/** One image reference in a Markdown body, with its 1-based line in that body. */
export interface MediaReference {
  path: string
  line: number
}

/** The theme fields the asset resolver needs; `null` when the document has no theme. */
export interface RenderThemeAssets {
  id: string
  logo?: string
  fonts?: { files?: string[] }
}

export interface ResolveRenderAssetsInput {
  documentPath: string
  media: readonly MediaReference[]
  theme: RenderThemeAssets | null
}

export interface RenderAssets {
  /** Bytes for Typst's file shadow, keyed by virtual path (`media/...` or `theme/...`). */
  files: Record<string, Uint8Array>
  /** Extra font files to load for the Typst compile. */
  fonts: Uint8Array[]
  /** Maps each media reference as written to its virtual path in `files`. */
  pathMap: Record<string, string>
  diagnostics: Diagnostic[]
}

type ReadOutcome =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; reason: string }

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkDirective)

type WalkNode = {
  type: string
  children?: WalkNode[]
  position?: { start?: { line?: number } }
}

function walk(node: unknown, visit: (node: WalkNode) => void): void {
  if (typeof node !== 'object' || node === null) return
  const current = node as WalkNode
  if (typeof current.type !== 'string') return
  visit(current)
  if (Array.isArray(current.children)) {
    for (const child of current.children) walk(child, visit)
  }
}

function lineOf(node: { position?: { start?: { line?: number } } }): number {
  return node.position?.start?.line ?? 1
}

/**
 * Collects image references from a Markdown body using the same parser and
 * reference resolution as `markdownToTypst`, including reference-style images.
 * Images inside an undefined reference are not rendered, so they are skipped.
 */
export function collectMediaReferences(markdownBody: string): MediaReference[] {
  const tree = parser.parse(markdownBody) as Root
  const definitions = new Map<string, Definition>()

  walk(tree, node => {
    if (node.type !== 'definition') return
    const definition = node as unknown as Definition
    if (!definitions.has(definition.identifier)) {
      definitions.set(definition.identifier, definition)
    }
  })

  const references: MediaReference[] = []
  walk(tree, node => {
    if (node.type === 'image') {
      const image = node as unknown as Image
      references.push({ path: image.url, line: lineOf(image) })
    } else if (node.type === 'imageReference') {
      const reference = node as unknown as ImageReference
      const definition = definitions.get(reference.identifier)
      if (definition) {
        references.push({ path: definition.url, line: lineOf(reference) })
      }
    }
  })
  return references
}

function decodePath(path: string): string {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

function isRemoteMedia(path: string): boolean {
  // Protocol-relative URLs and any URI scheme with at least two letters
  // (http:, https:, data:, file:, ...). Single-letter schemes are drive
  // letters, not URLs.
  return path.startsWith('//') || /^[a-z][a-z0-9+.-]+:/i.test(path)
}

function dirname(path: string): string {
  const slash = path.lastIndexOf('/')
  return slash === -1 ? '' : path.slice(0, slash)
}

function escapesWorkspace(baseDir: string, raw: string): boolean {
  const parts: string[] = []
  for (const part of `${baseDir}/${raw}`.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (parts.pop() === undefined) return true
    } else {
      parts.push(part)
    }
  }
  return false
}

function readFailureReason(error: StorageError): string {
  switch (error.code) {
    case 'not-found':
      return 'not found'
    case 'invalid-path':
      return 'invalid path'
    case 'conflict':
      return 'version conflict'
    case 'target-exists':
    case 'missing-template':
    case 'permission-lost':
      return 'workspace access was lost'
  }
}

function mediaDiagnostic(
  code: 'missing-media' | 'remote-media',
  message: string,
  line: number,
): Diagnostic {
  return {
    severity: 'error',
    code,
    message,
    source: 'media',
    location: { line },
  }
}

function themeDiagnostic(
  code: 'missing-media' | 'missing-font',
  message: string,
  file: string,
): Diagnostic {
  return {
    severity: 'error',
    code,
    message,
    source: 'media',
    location: { file },
  }
}

/**
 * Resolves document media and theme assets through a storage provider without
 * touching the network. Each workspace file is read at most once, even when
 * referenced several times.
 */
export async function resolveRenderAssets(
  provider: StorageProvider,
  input: ResolveRenderAssetsInput,
): Promise<RenderAssets> {
  const files: Record<string, Uint8Array> = {}
  const fonts: Uint8Array[] = []
  const pathMap: Record<string, string> = {}
  const diagnostics: Diagnostic[] = []
  const cache = new Map<string, ReadOutcome>()

  async function readOnce(workspacePath: string): Promise<ReadOutcome> {
    const cached = cache.get(workspacePath)
    if (cached) return cached
    const result = await provider.read(workspacePath)
    const outcome: ReadOutcome = result.ok
      ? { ok: true, bytes: result.value.bytes }
      : { ok: false, reason: readFailureReason(result.error) }
    cache.set(workspacePath, outcome)
    return outcome
  }

  const document = normalizePath(input.documentPath)
  const documentDir = document.ok ? dirname(document.value) : ''

  for (const reference of input.media) {
    const raw = reference.path

    if (isRemoteMedia(raw)) {
      diagnostics.push(mediaDiagnostic(
        'remote-media',
        `Media "${raw}" is remote; media must be local and nothing is fetched from the internet.`,
        reference.line,
      ))
      continue
    }

    if (raw === '' || raw.startsWith('/') || raw.includes('\\') || raw.includes('\0')) {
      diagnostics.push(mediaDiagnostic(
        'missing-media',
        `Media "${raw}" is not a valid relative path inside the workspace.`,
        reference.line,
      ))
      continue
    }

    // Markdown percent-encodes paths (`site plan.png` arrives as `site%20plan.png`).
    const decoded = decodePath(raw)
    const joined = documentDir ? `${documentDir}/${decoded}` : decoded
    const normalized = normalizePath(joined)
    if (!normalized.ok) {
      const escaped = escapesWorkspace(documentDir, raw)
      diagnostics.push(mediaDiagnostic(
        'missing-media',
        escaped
          ? `Media "${raw}" resolves outside the workspace.`
          : `Media "${raw}" is not a valid relative path inside the workspace.`,
        reference.line,
      ))
      continue
    }

    const workspacePath = normalized.value
    const read = await readOnce(workspacePath)
    if (!read.ok) {
      diagnostics.push(mediaDiagnostic(
        'missing-media',
        read.reason === 'not found'
          ? `Media "${raw}" is missing (looked for "${workspacePath}").`
          : `Media "${raw}" could not be read from "${workspacePath}" (${read.reason}).`,
        reference.line,
      ))
      continue
    }

    const virtualPath = `media/${workspacePath}`
    files[virtualPath] = read.bytes
    pathMap[raw] = virtualPath
  }

  const theme = input.theme
  if (theme) {
    const themeDir = `themes/${theme.id}`

    if (theme.logo !== undefined) {
      const rawLogo = theme.logo
      const normalized = normalizePath(rawLogo)
      if (!normalized.ok) {
        diagnostics.push(themeDiagnostic(
          'missing-media',
          `Theme logo "${rawLogo}" is not a valid path inside the theme folder.`,
          themeDir,
        ))
      } else {
        const workspacePath = `${themeDir}/${normalized.value}`
        const read = await readOnce(workspacePath)
        if (!read.ok) {
          diagnostics.push(themeDiagnostic(
            'missing-media',
            read.reason === 'not found'
              ? `Theme logo "${rawLogo}" is missing (looked for "${workspacePath}").`
              : `Theme logo "${rawLogo}" could not be read from "${workspacePath}" (${read.reason}).`,
            workspacePath,
          ))
        } else {
          files[`theme/${normalized.value}`] = read.bytes
        }
      }
    }

    const seenFonts = new Set<string>()
    for (const rawFont of theme.fonts?.files ?? []) {
      const normalized = normalizePath(rawFont)
      if (!normalized.ok) {
        diagnostics.push(themeDiagnostic(
          'missing-font',
          `Theme font file "${rawFont}" is not a valid path inside the theme folder.`,
          `${themeDir}/${rawFont}`,
        ))
        continue
      }
      const workspacePath = `${themeDir}/${normalized.value}`
      if (seenFonts.has(workspacePath)) continue
      seenFonts.add(workspacePath)

      const read = await readOnce(workspacePath)
      if (!read.ok) {
        diagnostics.push(themeDiagnostic(
          'missing-font',
          read.reason === 'not found'
            ? `Theme font file "${rawFont}" is missing (looked for "${workspacePath}").`
            : `Theme font file "${rawFont}" could not be read from "${workspacePath}" (${read.reason}).`,
          workspacePath,
        ))
      } else {
        fonts.push(read.bytes)
      }
    }
  }

  return { files, fonts, pathMap, diagnostics }
}

interface ParsedTypstString {
  value: string
  end: number
}

/** Parses a Typst string literal starting at `start`; returns null when malformed. */
function parseTypstString(source: string, start: number): ParsedTypstString | null {
  if (source[start] !== '"') return null
  let value = ''
  for (let i = start + 1; i < source.length; i++) {
    const char = source[i]
    if (char === '"') return { value, end: i + 1 }
    if (char !== '\\') {
      value += char
      continue
    }
    if (i + 1 >= source.length) return null
    const next = source[++i]
    switch (next) {
      case '\\':
        value += '\\'
        break
      case '"':
        value += '"'
        break
      case 'n':
        value += '\n'
        break
      case 'r':
        value += '\r'
        break
      case 't':
        value += '\t'
        break
      case 'u': {
        if (source[i + 1] !== '{') return null
        const close = source.indexOf('}', i + 2)
        if (close === -1) return null
        const hex = source.slice(i + 2, close)
        if (!/^[0-9a-f]+$/i.test(hex)) return null
        value += String.fromCodePoint(Number.parseInt(hex, 16))
        i = close
        break
      }
      default:
        value += next
    }
  }
  return null
}

function isEscaped(source: string, index: number): boolean {
  let count = 0
  for (let i = index - 1; i >= 0 && source[i] === '\\'; i--) count++
  return count % 2 === 1
}

/**
 * Generated Typst only uses string literals in code after `(`, `,`, `:` or `=`.
 * Bare quotes in markup text are ordinary characters and must not start a
 * skipped string span, or an unmatched quote would swallow later images.
 */
function startsTypstString(source: string, index: number): boolean {
  let i = index - 1
  while (i >= 0 && /\s/.test(source[i])) i--
  return i >= 0 && (source[i] === '(' || source[i] === ',' || source[i] === ':' || source[i] === '=')
}

/**
 * Rewrites only `#image("...")` first arguments whose decoded string is a key
 * in `pathMap`. Raw code, comments, text strings, escaped `#`, and other
 * commands such as `#link` are left untouched. Replacement paths are
 * Typst-string-escaped.
 */
export function rewriteTypstImagePaths(
  typst: string,
  pathMap: Record<string, string>,
): string {
  if (!typst.includes('#image(')) return typst

  let out = ''
  let i = 0
  while (i < typst.length) {
    const char = typst[i]

    // Raw blocks and inline raw spans use matching backtick runs.
    if (char === '`') {
      let run = 1
      while (typst[i + run] === '`') run++
      const fence = '`'.repeat(run)
      const close = typst.indexOf(fence, i + run)
      if (close === -1) {
        out += typst.slice(i)
        break
      }
      const end = close + run
      out += typst.slice(i, end)
      i = end
      continue
    }

    if (char === '/' && typst[i + 1] === '/') {
      const newline = typst.indexOf('\n', i + 2)
      const end = newline === -1 ? typst.length : newline
      out += typst.slice(i, end)
      i = end
      continue
    }

    if (char === '/' && typst[i + 1] === '*') {
      const close = typst.indexOf('*/', i + 2)
      const end = close === -1 ? typst.length : close + 2
      out += typst.slice(i, end)
      i = end
      continue
    }

    if (char === '"' && startsTypstString(typst, i)) {
      const parsed = parseTypstString(typst, i)
      if (!parsed) {
        out += char
        i++
        continue
      }
      out += typst.slice(i, parsed.end)
      i = parsed.end
      continue
    }

    if (char === '#' && !isEscaped(typst, i) && typst.startsWith('#image(', i)) {
      let argStart = i + '#image('.length
      while (argStart < typst.length && /\s/.test(typst[argStart])) argStart++
      const prefixEnd = i + '#image('.length
      if (typst[argStart] === '"') {
        const parsed = parseTypstString(typst, argStart)
        if (parsed && Object.hasOwn(pathMap, parsed.value)) {
          out += typst.slice(i, argStart) + typstString(pathMap[parsed.value])
          i = parsed.end
          continue
        }
      }
      out += typst.slice(i, prefixEnd)
      i = prefixEnd
      continue
    }

    out += char
    i++
  }
  return out
}
