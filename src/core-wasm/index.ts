/**
 * Facade for the main-thread WASM module (wisch-core without Typst).
 *
 * Synchronous, main-thread exports that rewrite the TS call sites in
 * `src/app/` and `src/render/` to use the Rust `wisch-core` functions
 * compiled to WASM, instead of the pure-function TS modules in `src/core/`.
 *
 * The implementation converts JSON-compatible values at the WASM boundary.
 */
import * as glue from 'virtual:wisch-light-engine-glue'
import url from 'virtual:wisch-light-engine-wasm'
import { wasmModule } from './module'

export interface Core {
  workspaceIdentity(parts: number[][]): string
  parseDocument(source: string, file: string): ParsedDocument
  frontmatterRegion(source: string): FrontmatterRegion
  frontmatterFieldLine(source: string, field: string): number | null
  setFieldValue(source: string, path: FieldPath, edit: FieldEdit): EditResult
  replaceFrontmatterText(source: string, text: string): EditResult
  getFieldValue(data: unknown, path: FieldPath): { value?: unknown }
  formatScalar(value: unknown): string
  documentSettingsFromData(data: Record<string, unknown>): SettingsOverrides
  resolveSettings(input: SettingsInput): ResolvedSettings
  recordSettings(source: string, file: string, active: ActiveSettings): { source: string; recorded: boolean }
  setTemplateField(source: string, id: string): string
  computeFormulas(data: Record<string, unknown>): { data: Record<string, unknown>; diagnostics: FormulaDiagnostic[] }
  markdownToHtml(body: string): string
  markdownToTypst(body: string): { typst: string; diagnostics: MarkdownDiagnostic[]; lineMap: LineMap }
  parseLayoutFields(source: string): { declaration: LayoutDeclaration; diagnostics: LayoutDiagnostic[] }
  builtinLayoutIds(): BuiltinLayoutId[]
  builtinLayoutSource(id: string): string | null
  validateAgainstLayout(declaration: LayoutDeclaration, data: Record<string, unknown>, profile: Record<string, unknown> | null): LayoutValidationProblem[]
  isCalendarDate(value: unknown): value is string
  isBlankDate(value: unknown): boolean
  withDocumentDates(data: Record<string, unknown>, today: string): Record<string, unknown>
  paperFormats(): PaperFormat[]
  defaultPaperFormat(): PaperFormat
  isPaperFormat(value: unknown): value is PaperFormat
  typstPaper(format: PaperFormat): 'a4' | 'us-letter'
  defaultTheme(): Theme
  typstString(value: string): string
  builtinThemeIds(): BuiltinThemeId[]
  parseTheme(source: unknown): { theme: Theme; diagnostics: ThemeDiagnostic[] }
  isBuiltinTheme(id: unknown): id is BuiltinThemeId
  builtinTheme(id: string): Theme | null
}

export interface ActiveSettings {
  profile: string | null
  theme: string
  layout: string
  locale: string
}

type SettingsOverrides = Partial<ActiveSettings>

export interface SettingsInput {
  document: SettingsOverrides
  workspace: SettingsOverrides | null
  /** Theme suggested by the profile selected by an initial resolution. */
  suggested?: string
  /** Workspace lookups keyed by `kind:id`. */
  index?: Record<string, { path: string } | { severity: 'error' | 'warning'; message: string; suggestion?: string }>
  browserLocale: string
}

export interface ResolvedSettings {
  settings: ActiveSettings
  sources: Record<keyof ActiveSettings, 'document' | 'profile' | 'workspace' | 'builtin'>
  diagnostics: { severity: 'error' | 'warning'; code: string; message: string; suggestion?: string }[]
}

export interface ParsedDocument {
  data: Record<string, unknown>
  settings: ActiveSettings & { title: string; date: string; template: string }
  diagnostics: { severity: 'error' | 'warning'; code: string; message: string; line?: number; path: string }[]
  body: string
  bodyStartLine: number
  label: string
}

export interface FrontmatterRegion {
  status: 'none' | 'unclosed' | 'open'
  text: string
  /** UTF-16 offset after the closing delimiter, or zero without one. */
  bodyOffset: number
}

export type FieldPath = readonly (string | number)[]
/** An explicit null value is distinct from removing the field. */
export type FieldEdit = { value: unknown } | { remove: true }
export interface EditResult {
  source: string
  changed: boolean
  error?: string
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

/** Maps a 1-based Typst output line to the 1-based Markdown body line it came from. */
export type LineMap = Record<number, number>

/** Layout field types (mirrors `src/core/layouts/fields.ts`). */
export type LayoutFieldType = 'string' | 'text' | 'number' | 'date' | 'boolean' | 'list' | 'object'

export interface LayoutField {
  type: LayoutFieldType
  required: boolean
  label?: string
  help?: string
  default?: unknown
  /** Item fields for `list`. */
  of?: Record<string, LayoutField>;
  /** Nested fields for `object`. */
  fields?: Record<string, LayoutField>;
}

export type LayoutDeclaration = {
  fields: Record<string, LayoutField>;
  profile: Record<string, LayoutField>;
}

export interface Theme {
  name: string
  logo?: string
  colors: { text: string; accent: string; muted: string }
  fonts: { body: string; heading: string; files?: string[] }
  sizes: { body: number; small: number; h1: number; h2: number; h3: number }
  spacing: { paragraph: number; margin: { top: number; right: number; bottom: number; left: number } }
}

/** Shared layout error code (mirrors `src/core/layouts/fields.ts`). */
export const INVALID_LAYOUT_FIELDS_CODE = 'invalid-layout-fields'

/** Ids of the built-in layouts. */
export type BuiltinLayoutId = 'plain' | 'letter' | 'proposal' | 'agreement' | 'invoice'

export interface LayoutValidationProblem {
  severity: 'error'
  code: string
  message: string
  source: 'layout'
  location: { field: string }
}

const module = wasmModule(glue, url)
// Wasm strings use UTF-8. Reject lone surrogates on writes before the bridge
// can turn them into replacement characters in an otherwise unrelated line.
const loneSurrogate = /[\uD800-\uDFFF]/u

const core: Core = {
  workspaceIdentity: parts => module.guard(() => glue.workspaceIdentity(parts.map(part => new Uint8Array(part)))).toString(),

  parseDocument: (source, file) => JSON.parse(module.guard(() => glue.parse_document(source, file))),
  frontmatterRegion: source => JSON.parse(module.guard(() => glue.frontmatter_region(source))),
  frontmatterFieldLine: (source, field) => module.guard(() => glue.frontmatter_field_line(source, field)) ?? null,
  setFieldValue: (source, path, edit) => {
    if (loneSurrogate.test(source)) return { source, changed: false, error: 'Source contains an unpaired surrogate' }
    let value: string | undefined
    if ('value' in edit) {
      value = JSON.stringify(edit.value)
      if (value === undefined) return { source, changed: false, error: 'Expected a JSON value' }
    }
    try {
      return JSON.parse(module.guard(() => glue.set_frontmatter_field(source, JSON.stringify(path), value)))
    } catch (error) {
      if (typeof error === 'string') return { source, changed: false, error }
      throw error
    }
  },
  replaceFrontmatterText: (source, text) => {
    if (loneSurrogate.test(source) || loneSurrogate.test(text)) {
      return { source, changed: false, error: 'Source contains an unpaired surrogate' }
    }
    return JSON.parse(module.guard(() => glue.replace_frontmatter(source, text)))
  },
  getFieldValue: (data, path) => JSON.parse(module.guard(() => glue.get_frontmatter_field(JSON.stringify(data), JSON.stringify(path)))),
  formatScalar: value => module.guard(() => glue.format_frontmatter_scalar(JSON.stringify(value))),
  documentSettingsFromData: data => JSON.parse(module.guard(() => glue.document_settings(JSON.stringify(data)))),
  resolveSettings: input => JSON.parse(module.guard(() => glue.resolve_settings(JSON.stringify(input)))),
  recordSettings: (source, file, active) => loneSurrogate.test(source)
    ? { source, recorded: false }
    : JSON.parse(module.guard(() => glue.record_settings(source, file, JSON.stringify(active)))),
  setTemplateField: (source, id) => {
    if (loneSurrogate.test(source) || loneSurrogate.test(id)) throw new Error('Source contains an unpaired surrogate')
    try {
      return module.guard(() => glue.set_template_field(source, id))
    } catch (error) {
      if (typeof error === 'string') throw new Error(error)
      throw error
    }
  },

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
      lineMap: parsed.lineMap ?? {},
    }
  },

  parseLayoutFields: source => {
    const parsed = JSON.parse(module.guard(() => glue.parse_layout_fields(source)))
    return parsed
  },
  builtinLayoutIds: () => JSON.parse(module.guard(() => glue.builtin_layout_ids())),
  builtinLayoutSource: id => module.guard(() => glue.builtin_layout_source(id)) ?? null,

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

  withDocumentDates: (data, today) => {
    const parsed = JSON.parse(module.guard(() => glue.with_document_dates(JSON.stringify(data), today)))
    return parsed
  },

  paperFormats: () => JSON.parse(module.guard(() => glue.paper_formats())),
  defaultPaperFormat: () => module.guard(() => glue.default_paper_format()) as PaperFormat,

  isPaperFormat: (value): value is PaperFormat => {
    if (typeof value !== 'string') return false
    return module.guard(() => glue.is_paper_format(value))
  },

  typstPaper: format => module.guard(() => glue.typst_paper(format)).toString() as 'a4' | 'us-letter',

  defaultTheme: () => JSON.parse(module.guard(() => glue.default_theme())),
  typstString: value => module.guard(() => glue.typst_string(value)),
  builtinThemeIds: () => JSON.parse(module.guard(() => glue.builtin_theme_ids())),

  parseTheme: source => {
    const parsed = JSON.parse(module.guard(() => glue.parse_theme(JSON.stringify(source))))
    return parsed
  },

  isBuiltinTheme: (value): value is BuiltinThemeId => {
    if (typeof value !== 'string') return false
    return module.guard(() => glue.is_builtin_theme(value))
  },

  builtinTheme: (id: string): Theme | null => {
    const result = module.guard(() => glue.builtin_theme(id))
    return result == null ? null : (JSON.parse(result) as Theme)
  },
}

/** A calendar day in the user's time zone, without a conversion to UTC. */
export function localDateString(date: Date = new Date()): string {
  const year = String(date.getFullYear()).padStart(4, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

let activeCore: Core | undefined

/** Install an initialized backend for synchronous consumers. */
export function installCore(provider: Core): void {
  activeCore = provider
}

export function currentCore(): Core {
  if (!activeCore) throw new Error('The Wisch core has not been initialized')
  return activeCore
}

/** Whether synchronous consumers can call the core already. */
export function isCoreLoaded(): boolean {
  return activeCore !== undefined
}

export async function loadCore(): Promise<Core> {
  if (activeCore) return activeCore
  await module.load()
  activeCore ??= core
  return activeCore
}

export function computeFormulas(data: Record<string, unknown>) {
  return currentCore().computeFormulas(data)
}

export function markdownToHtml(body: string) {
  return currentCore().markdownToHtml(body)
}

export function markdownToTypst(body: string) {
  return currentCore().markdownToTypst(body)
}

export function parseLayoutFields(source: string) {
  return currentCore().parseLayoutFields(source)
}

export function builtinLayoutIds() {
  return currentCore().builtinLayoutIds()
}

export function builtinLayoutSource(id: string) {
  return currentCore().builtinLayoutSource(id)
}

export function builtinThemeIds() {
  return currentCore().builtinThemeIds()
}

export function validateAgainstLayout(declaration: LayoutDeclaration, data: Record<string, unknown>, profile: Record<string, unknown> | null) {
  return currentCore().validateAgainstLayout(declaration, data, profile)
}

export function isCalendarDate(value: unknown): value is string {
  return currentCore().isCalendarDate(value)
}

export function isBlankDate(value: unknown): boolean {
  return currentCore().isBlankDate(value)
}

export function withDocumentDates(data: Record<string, unknown>, today: string) {
  return currentCore().withDocumentDates(data, today)
}

export function parseTheme(source: unknown) {
  return currentCore().parseTheme(source)
}

export function builtinTheme(id: BuiltinThemeId): Theme | null {
  return currentCore().builtinTheme(id)
}

export function isBuiltinTheme(id: unknown): id is BuiltinThemeId {
  return currentCore().isBuiltinTheme(id)
}

export function isPaperFormat(value: unknown): value is PaperFormat {
  return currentCore().isPaperFormat(value)
}

export function typstString(value: string): string {
  return currentCore().typstString(value)
}

export function defaultPaperFormat(): PaperFormat {
  return currentCore().defaultPaperFormat()
}
