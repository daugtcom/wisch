import type { Diagnostic as FrontmatterDiagnostic } from '../frontmatter/types'
import type { Diagnostic as MarkdownDiagnostic } from '../markdown'
import type { ThemeDiagnostic } from '../theme/schema'
import type { WorkspaceDiagnostic } from '../../core-wasm/workspace'
import type { Diagnostic, DiagnosticLocation } from './types'

/** Adapts frontmatter parser and settings validation diagnostics. */
export function fromFrontmatter(diagnostics: readonly FrontmatterDiagnostic[]): Diagnostic[] {
  return diagnostics.map((diagnostic) => {
    let location: DiagnosticLocation | undefined
    if (diagnostic.line !== undefined) location = { line: diagnostic.line }
    else if (diagnostic.path !== undefined) location = { file: diagnostic.path }
    return {
      severity: diagnostic.severity,
      code: diagnostic.code,
      message: diagnostic.message,
      source: 'frontmatter',
      ...(location ? { location } : {}),
    }
  })
}

/**
 * Adapts Markdown diagnostics. Markdown line numbers are relative to the body,
 * so `bodyStartLine` (the file line of the first body line) turns them into
 * file line numbers.
 */
export function fromMarkdown(
  diagnostics: readonly MarkdownDiagnostic[],
  bodyStartLine = 1,
): Diagnostic[] {
  return diagnostics.map((diagnostic) => {
    const location: DiagnosticLocation | undefined =
      diagnostic.line !== undefined
        ? { line: bodyStartLine + diagnostic.line - 1 }
        : undefined
    return {
      severity: diagnostic.severity,
      code: diagnostic.code,
      message: diagnostic.message,
      source: 'markdown',
      ...(location ? { location } : {}),
    }
  })
}

/** Adapts theme schema diagnostics; `path` becomes a field location. */
export function fromTheme(
  diagnostics: readonly ThemeDiagnostic[],
  file = 'theme.json',
): Diagnostic[] {
  return diagnostics.map((diagnostic) => ({
    severity: diagnostic.severity,
    code: diagnostic.code,
    message: diagnostic.message,
    source: 'theme',
    location: diagnostic.path ? { field: diagnostic.path } : { file },
  }))
}

/** Adapts workspace index and resolve diagnostics. */
export function fromWorkspace(diagnostics: readonly WorkspaceDiagnostic[]): Diagnostic[] {
  return diagnostics.map((diagnostic) => ({
    severity: diagnostic.severity,
    code: diagnostic.code,
    message: diagnostic.message,
    source: 'workspace',
    ...(diagnostic.suggestion !== undefined ? { suggestion: diagnostic.suggestion } : {}),
  }))
}
