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

/** Maps a 1-based Typst output line to the 1-based Markdown body line it came from. */
export type LineMap = Map<number, number>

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

/** Shared layout error code (mirrors `src/core/layouts/fields.ts`). */
export const INVALID_LAYOUT_FIELDS_CODE = 'invalid-layout-fields'

/** Ids of the built-in layouts. */
export type BuiltinLayoutId = 'plain' | 'letter' | 'proposal' | 'agreement' | 'invoice'

/** Layout field types (mirrors `src/core/layouts/fields.ts`). */
export type LayoutFieldType = 'string' | 'text' | 'number' | 'date' | 'boolean' | 'list' | 'object'