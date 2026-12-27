/**
 * Facade for the main-thread WASM module (wisch-core without Typst).
 *
 * Synchronous, main-thread exports that rewrite the TS call sites in
 * `src/app/` and `src/render/` to use the Rust `wisch-core` functions
 * compiled to WASM, instead of the pure-function TS modules in `src/core/`.
 *
 * Every function takes simple JS types (String, Vec<Uint8Array>, boolean)
 * and passes complex data as JSON strings. The TS layer does JSON.parse /
 * JSON.stringify to bridge the gap.
 */
import * as glue from 'virtual:wisch-light-engine-glue'
import url from 'virtual:wisch-light-engine-wasm'
import { wasmModule } from './module'

export interface Core {
  workspaceIdentity(parts: Uint8Array[]): string
  computeFormulas(data: Record<string, unknown>): { data: Record<string, unknown>; diagnostics: FormulaDiagnostic[] }
  markdownToHtml(body: string): string
  markdownToTypst(body: string): { typst: string; diagnostics: MarkdownDiagnostic[]; lineMap: Map<number, number> }
  parseLayoutFields(source: string): { declaration: Record<string, unknown>; diagnostics: LayoutDiagnostic[] }
  validateAgainstLayout(declaration: Record<string, unknown>, data: Record<string, unknown>, profile: Record<string, unknown>): LayoutValidationProblem[]
  isCalendarDate(value: unknown): value is string
  isBlankDate(value: unknown): boolean
  withDocumentDates(data: Record<string, unknown>, now?: Date): Record<string, unknown>
  paperFormats(): PaperFormat[]
  isPaperFormat(value: unknown): value is PaperFormat
  typstPaper(format: PaperFormat): 'a4' | 'us-letter'
  defaultTheme(): { name: string; colors: { text: string; accent: string; muted: string }; fonts: { body: string; heading: string; files?: string[] } }
  parseTheme(source: Record<string, unknown>): { theme: { name: string; colors: { text: string; accent: string; muted: string }; fonts: { body: string; heading: string; files?: string[] } }; diagnostics: ThemeDiagnostic[] }
  isBuiltinTheme(id: unknown): id is BuiltinThemeId
  builtinTheme(id: string): Record<string, unknown> | null
}

export type FormulaDiagnostic = {
  severity: 'error'
  code: string
  message: string
  path: string
}

export type MarkdownDiagnostic = {
  severity: 'error' | 'warning'
  code: string
  message: string
  line?: number
}

export type LayoutDiagnostic = {
  severity: 'error'
  code: string
  message: string
  source: 'layout'
  location: { line: number }
}

export type ThemeDiagnostic = {
  severity: 'error'
  code: string
  message: string
  path: string
}

export type PaperFormat = 'a4' | 'letter'
export type BuiltinThemeId = 'classic' | 'modern' | 'compact'

export interface LayoutValidationProblem {
  severity: 'error'
  code: string
  message: string
  source: 'layout'
  location: { field: string }
}

const module = wasmModule(glue, url)

const core: Core = {
  workspaceIdentity: parts => module.guard(() => glue.workspaceIdentity(parts)).toString(),

  computeFormulas: data => {
    const parsed = JSON.parse(module.guard(() => glue.compute_formulas(JSON.stringify(data))))
    return parsed
  },

  markdownToHtml: body => module.guard(() => glue.markdown_to_html(body)).toString(),

  markdownToTypst: body => {
    const parsed = JSON.parse(module.guard(() => glue.markdown_to_typst(body)))
    return {
      typst: parsed.typst,
      diagnostics: parsed.diagnostics,
      lineMap: new Map(Object.entries(parsed.lineMap ?? {}).map(([k, v]) => [Number(k), Number(v)])),
    }
  },

  parseLayoutFields: source => {
    const parsed = JSON.parse(module.guard(() => glue.parse_layout_fields(source)))
    return parsed
  },

  validateAgainstLayout: (declaration, data, profile) => {
    const parsed = JSON.parse(module.guard(() => glue.validate_layout_fields(
      JSON.stringify(declaration),
      JSON.stringify(data),
      JSON.stringify(profile),
    )))
    return parsed
  },

  isCalendarDate: (value): value is string => {
    if (typeof value !== 'string') return false
    return module.guard(() => glue.is_calendar_date(value))
  },

  isBlankDate: value => {
    if (value == null) return true
    if (typeof value !== 'string') return false
    return module.guard(() => glue.is_blank_date(value))
  },

  withDocumentDates: (data, now = new Date()) => {
    const localDate = localDateString(now)
    const parsed = JSON.parse(module.guard(() => glue.with_document_dates(JSON.stringify(data), localDate)))
    return parsed
  },

  paperFormats: () => JSON.parse(module.guard(() => glue.paper_formats())),

  isPaperFormat: (value): value is PaperFormat => {
    if (typeof value !== 'string') return false
    return module.guard(() => glue.is_paper_format(value))
  },

  typstPaper: format => module.guard(() => glue.typst_paper(format)).toString() as 'a4' | 'us-letter',

  defaultTheme: () => JSON.parse(module.guard(() => glue.default_theme())),

  parseTheme: source => {
    const parsed = JSON.parse(module.guard(() => glue.parse_theme(JSON.stringify(source))))
    return parsed
  },

  isBuiltinTheme: (value): value is BuiltinThemeId => {
    if (typeof value !== 'string') return false
    return module.guard(() => glue.is_builtin_theme(value))
  },

  builtinTheme: id => {
    const result = module.guard(() => glue.builtin_theme(id))
    return result == null ? null : JSON.parse(result)
  },
}

/** A calendar day in the user's time zone, without a conversion to UTC. */
export function localDateString(date: Date = new Date()): string {
  const year = String(date.getFullYear()).padStart(4, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export async function loadCore(): Promise<Core> {
  await module.load()
  return core
}

export { core }
