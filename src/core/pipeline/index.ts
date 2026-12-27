/**
 * The render pipeline shared by the editor preview, PDF export and agents:
 *
 * document source → frontmatter → resolved profile, theme and layout →
 * formulas → placeholders → Markdown to Typst → theme preamble and layout →
 * Typst project with workspace media and fonts → PDF bytes.
 *
 * Analysis lives in `analyzeSource`; this module composes the Typst project
 * and hands it to an injected render function (the Typst worker in the
 * browser, a fake in tests), so it stays free of browser APIs.
 */
import { analyzeDocument, analyzeSource } from '../agent-commands/analyze'
import type { AgentResult, DocumentAnalysis, RenderCallback } from '../agent-commands/types'
import { rewriteTypstImagePaths } from '../assets'
import type { Diagnostic } from '../diagnostics'
import { BUILTIN_LAYOUTS } from '../layouts'
import type { StorageProvider, VersionTag } from '../storage/provider'
import {
  builtinTheme,
  DEFAULT_THEME,
  isBuiltinTheme,
  themeToTypst,
  typstString,
  type BuiltinThemeId,
  type Theme,
} from '../theme'
import type { WorkspaceIndex } from '../../core-wasm/workspace'

/** Everything the Typst compiler needs: the main file, shadow files by path and extra fonts. */
export interface TypstProject {
  /** Source of `/main.typ`. */
  main: string
  /** Files mapped next to it, keyed by path without a leading slash, such as `body.typ`. */
  files: Record<string, Uint8Array>
  fonts: Uint8Array[]
}

/** Compiles a Typst project to PDF bytes; throws with Typst's diagnostics when compilation fails. */
export type RenderTypst = (project: TypstProject) => Promise<Uint8Array>

/** Loads the bundled font files of a built-in theme. */
export type LoadBuiltinFonts = (theme: BuiltinThemeId) => Promise<Uint8Array[]>

export interface RenderOptions {
  render: RenderTypst
  loadBuiltinFonts?: LoadBuiltinFonts
  /**
   * `preview` always renders, with blank placeholders shown as markers.
   * `export` refuses while any diagnostic blocks export.
   */
  mode: 'preview' | 'export'
}

export type RenderResult =
  | { ok: true; pdf: Uint8Array; pageCount: number; typst: TypstProject }
  | { ok: false; code: 'blocked'; blocking: Diagnostic[] }
  | { ok: false; code: 'render-failed'; message: string; typst: TypstProject }

export interface RenderedDocument {
  analysis: DocumentAnalysis
  /** Every diagnostic for the document; the same list the export gate checks. */
  diagnostics: Diagnostic[]
  canExport: boolean
  result: RenderResult
}

// Signature lines for `:::signatures`, one column per signer, never split across pages.
const SIGNATURES = `#let wisch-signatures(signers) = block(breakable: false, grid(
  columns: (1fr,) * calc.max(signers.len(), 1),
  column-gutter: 12mm,
  ..signers.map(s => block(breakable: false)[
    #v(14mm)
    #line(length: 100%, stroke: 0.5pt)
    #if s.name != none [#s.name \\ ]
    #if s.role != none [#s.role \\ ]
    #if s.party != none [#s.party]
  ])
))
`

function isBlank(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '')
}

/**
 * Converts frontmatter data into a Typst value literal following the layout
 * convention in `src/core/layouts/builtin/README.md`: quoted keys, trailing
 * commas, `(:)` for empty objects, and object keys with a null or blank value
 * left out so layout defaults apply.
 */
export function typstValue(value: unknown): string {
  if (value === null || value === undefined) return 'none'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 'none'
    return String(value).replace('e+', 'e')
  }
  if (typeof value === 'string') return typstString(value)
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? 'none' : typstString(value.toISOString().slice(0, 10))
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return '()'
    return `(${value.map(typstValue).join(', ')},)`
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, item]) => !isBlank(item))
    if (entries.length === 0) return '(:)'
    return `(${entries.map(([key, item]) => `${typstString(key)}: ${typstValue(item)}`).join(', ')},)`
  }
  return 'none'
}

function themeOf(analysis: DocumentAnalysis): Theme {
  if (analysis.theme.theme) return analysis.theme.theme
  if (isBuiltinTheme(analysis.theme.id)) return builtinTheme(analysis.theme.id)
  // A missing workspace theme blocks export; the preview uses the defaults meanwhile.
  return DEFAULT_THEME
}

const encoder = new TextEncoder()

/**
 * Builds the Typst project for an analysed document, following the layout
 * convention in `src/core/layouts/builtin/README.md`: `/main.typ` is the theme
 * preamble, `#let doc` (computed frontmatter plus the resolved locale),
 * `#let profile` and the layout source; `/body.typ` is the converted body,
 * which the layout places with `#include "body.typ"`.
 */
export async function composeTypst(
  analysis: DocumentAnalysis,
  loadBuiltinFonts?: LoadBuiltinFonts,
): Promise<TypstProject> {
  const theme = themeOf(analysis)
  const files: Record<string, Uint8Array> = { ...analysis.assets.files }

  // The theme logo is mapped under `theme/`; point the preamble there, or drop
  // it when it could not be read so the preview still renders.
  const logo = theme.logo !== undefined && files[`theme/${theme.logo}`] ? `/theme/${theme.logo}` : undefined
  const mapped: Theme = { ...theme }
  if (logo === undefined) delete mapped.logo
  else mapped.logo = logo

  const doc = { ...analysis.computed, locale: analysis.settings.locale }
  const layout = analysis.layout.source ?? BUILTIN_LAYOUTS.plain.source
  const main = [
    themeToTypst(mapped, analysis.settings.paper),
    `#let doc = ${typstValue(doc)}\n`,
    `#let profile = ${typstValue(analysis.profile?.data ?? {})}\n`,
    layout,
  ].join('')

  // The body is its own module, so it brings the helpers it calls.
  const body = rewriteTypstImagePaths(analysis.typst, analysis.assets.pathMap)
  files['body.typ'] = encoder.encode(`${SIGNATURES}${body}\n`)

  const builtinFonts = isBuiltinTheme(analysis.theme.id) && loadBuiltinFonts
    ? await loadBuiltinFonts(analysis.theme.id)
    : []
  return { main, files, fonts: [...builtinFonts, ...analysis.assets.fonts] }
}

/** Counts the pages of a PDF from its page tree root. */
export function countPdfPages(pdf: Uint8Array): number {
  const text = new TextDecoder('latin1').decode(pdf)
  let count = 0
  for (const match of text.matchAll(/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/g)) {
    count = Math.max(count, Number(match[1] ?? match[2]))
  }
  if (count > 0) return count
  return [...text.matchAll(/\/Type\s*\/Page\b(?!s)/g)].length
}

/** Renders an analysed document. Export refuses while diagnostics block it. */
export async function renderAnalysis(analysis: DocumentAnalysis, options: RenderOptions): Promise<RenderResult> {
  if (options.mode === 'export' && !analysis.canExport) {
    return { ok: false, code: 'blocked', blocking: analysis.blocking }
  }
  const typst = await composeTypst(analysis, options.loadBuiltinFonts)
  let pdf: Uint8Array
  try {
    pdf = await options.render(typst)
  } catch (error) {
    return { ok: false, code: 'render-failed', message: error instanceof Error ? error.message : String(error), typst }
  }
  return { ok: true, pdf, pageCount: countPdfPages(pdf), typst }
}

export interface RenderDocumentInput extends RenderOptions {
  provider: StorageProvider
  index?: WorkspaceIndex
  path: string
  /** Unsaved text to render instead of the saved file. */
  source?: string
  versionTag?: VersionTag | null
  browserLocale?: string
  now?: Date
}

/** Analyses and renders one document of a workspace. */
export async function renderDocument(input: RenderDocumentInput): Promise<AgentResult<RenderedDocument>> {
  const analysed = input.source === undefined
    ? await analyzeDocument(input.provider, input.index, input.path, input.browserLocale, input.now)
    : await analyzeSource(input.provider, input.index, input.path, input.source, input.versionTag ?? null, input.browserLocale, input.now)
  if (!analysed.ok) return analysed
  const analysis = analysed.value
  const result = await renderAnalysis(analysis, input)
  return {
    ok: true,
    value: { analysis, diagnostics: analysis.diagnostics, canExport: analysis.canExport, result },
  }
}

/** Adapts the pipeline to the agent commands' render callback. */
export function createRenderCallback(render: RenderTypst, loadBuiltinFonts?: LoadBuiltinFonts): RenderCallback {
  return async analysis => {
    const result = await renderAnalysis(analysis, { render, loadBuiltinFonts, mode: 'preview' })
    if (!result.ok) throw new Error(result.code === 'render-failed' ? result.message : 'Rendering was blocked.')
    return { pdf: result.pdf, pageCount: result.pageCount, pages: [], warnings: [] }
  }
}
