export type DiagnosticSeverity = 'error' | 'warning'

export type DiagnosticSource =
  | 'frontmatter'
  | 'settings'
  | 'formula'
  | 'placeholder'
  | 'markdown'
  | 'layout'
  | 'theme'
  | 'media'
  | 'workspace'

export type DiagnosticLocation =
  | { line: number; column?: number }
  | { field: string }
  | { file: string }

/**
 * One problem found anywhere in a document, its settings or its workspace.
 *
 * Severity is part of the diagnostic, but only `canExport` decides whether an
 * error blocks PDF export.
 */
export interface Diagnostic {
  severity: DiagnosticSeverity
  code: string
  message: string
  source: DiagnosticSource
  location?: DiagnosticLocation
  suggestion?: string
}
