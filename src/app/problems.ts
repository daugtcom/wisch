/**
 * The editor's problem model: every diagnostic from the pipeline, located on
 * a source line, a form field or a workspace file, plus the ordering and
 * grouping the problems list shows. Pure, so it can be unit tested.
 */
import type { DiagnosticSeverity, DiagnosticSource } from '../core/diagnostics'

export type ProblemSource = DiagnosticSource | 'render'

export interface Problem {
  severity: DiagnosticSeverity
  message: string
  code?: string
  source?: ProblemSource
  /** 1-based line in the document source, for inline marks and editor jumps. */
  line?: number
  /** Document field path, or a theme JSON field path when `source` is `theme`. */
  field?: string
  /** Workspace file the problem belongs to (theme, layout, wisch.json, asset). */
  file?: string
  /** 1-based line inside `file`, when the problem belongs to a workspace file. */
  fileLine?: number
}

/** Where choosing a problem takes the user. */
export type ProblemTarget =
  | { kind: 'line'; line: number }
  | { kind: 'field'; field: string }
  | { kind: 'area'; field?: string }

const SOURCE_LABELS: Record<ProblemSource, string> = {
  frontmatter: 'frontmatter',
  settings: 'settings',
  formula: 'formula',
  placeholder: 'placeholder',
  markdown: 'markdown',
  layout: 'layout',
  theme: 'theme',
  media: 'media',
  workspace: 'workspace',
  render: 'render',
}

/** A short label for the pipeline stage that produced a problem. */
export function problemSourceLabel(problem: Problem): string {
  return problem.source ? SOURCE_LABELS[problem.source] : 'document'
}

function isThemeProblem(problem: Problem): boolean {
  return problem.source === 'theme'
    || problem.file?.startsWith('themes/') === true
    || problem.code === 'missing-theme'
    || problem.code === 'invalid-theme'
    || problem.code === 'missing-font'
}

function isLayoutProblem(problem: Problem): boolean {
  return problem.source === 'layout'
    || problem.file?.startsWith('layouts/') === true
    || problem.code === 'missing-layout'
    || problem.code === 'invalid-layout'
}

function isProfileProblem(problem: Problem): boolean {
  return problem.file?.startsWith('profiles/') === true
    || problem.code === 'missing-profile'
    || problem.code === 'invalid-profile'
}

/**
 * Decides how to jump to a problem. Layout field errors open the Fields form
 * even when the field also has a frontmatter line; line-located diagnostics
 * open the editor; file-based theme, layout and workspace problems focus the
 * matching picker or the Fields area.
 */
export function problemTarget(problem: Problem): ProblemTarget {
  if (problem.source === 'layout' && problem.field) {
    return { kind: 'field', field: problem.field }
  }
  if (problem.line !== undefined) return { kind: 'line', line: problem.line }
  if (problem.field && problem.source !== 'theme') {
    return { kind: 'field', field: problem.field }
  }
  if (isThemeProblem(problem)) return { kind: 'area', field: 'theme' }
  if (isLayoutProblem(problem)) return { kind: 'area', field: 'layout' }
  if (isProfileProblem(problem)) return { kind: 'area', field: 'profile' }
  if (problem.field) return { kind: 'field', field: problem.field }
  return { kind: 'area' }
}

/** Line, field or file text shown beside a problem's message. */
export function problemLocation(problem: Problem): string {
  if (problem.source === 'layout' && problem.field) return `Field ${problem.field}`
  if (problem.line !== undefined) return `Line ${problem.line}`
  if (problem.field && problem.file) {
    const where = problem.fileLine === undefined ? problem.file : `${problem.file}:${problem.fileLine}`
    return `${where} · ${problem.field}`
  }
  if (problem.field) return `Field ${problem.field}`
  if (problem.file) return problem.fileLine === undefined ? problem.file : `${problem.file}:${problem.fileLine}`
  return 'Document'
}

/** A problem for a render that failed after analysis, such as a Typst error. */
export function renderFailureProblem(message: string): Problem {
  return {
    severity: 'error',
    code: 'render-failed',
    source: 'render',
    message: message.trim() || 'The preview could not be updated.',
  }
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function problemRank(problem: Problem): number {
  const target = problemTarget(problem)
  if (target.kind === 'line') return 0
  if (target.kind === 'field') return 1
  return problem.file ? 2 : 3
}

function compareProblems(a: Problem, b: Problem): number {
  if (a.severity !== b.severity) return a.severity === 'error' ? -1 : 1
  const targetA = problemTarget(a)
  const targetB = problemTarget(b)
  const rankDiff = problemRank(a) - problemRank(b)
  if (rankDiff !== 0) return rankDiff
  if (targetA.kind === 'line' && targetB.kind === 'line' && targetA.line !== targetB.line) {
    return targetA.line - targetB.line
  }
  if (targetA.kind === 'field' && targetB.kind === 'field') {
    const field = compareStrings(targetA.field, targetB.field)
    if (field !== 0) return field
  }
  const file = compareStrings(a.file ?? '', b.file ?? '')
  if (file !== 0) return file
  const field = compareStrings(a.field ?? '', b.field ?? '')
  if (field !== 0) return field
  const source = compareStrings(a.source ?? '', b.source ?? '')
  if (source !== 0) return source
  const code = compareStrings(a.code ?? '', b.code ?? '')
  if (code !== 0) return code
  return compareStrings(a.message, b.message)
}

/** Errors first, then by location: source lines ascending, fields, files, the rest. */
export function sortProblems(problems: readonly Problem[]): Problem[] {
  return [...problems].sort(compareProblems)
}

export interface ProblemGroup {
  severity: DiagnosticSeverity
  label: string
  problems: Problem[]
}

/** Sorted problems grouped into non-empty Errors and Warnings sections. */
export function groupProblems(problems: readonly Problem[]): ProblemGroup[] {
  const sorted = sortProblems(problems)
  const groups: ProblemGroup[] = []
  for (const severity of ['error', 'warning'] as const) {
    const list = sorted.filter(problem => problem.severity === severity)
    if (list.length > 0) {
      groups.push({ severity, label: severity === 'error' ? 'Errors' : 'Warnings', problems: list })
    }
  }
  return groups
}

/** Header text such as "2 errors" or "1 error, 1 warning". */
export function problemSummary(problems: readonly Problem[]): string {
  const errors = problems.filter(problem => problem.severity === 'error').length
  const warnings = problems.length - errors
  const parts: string[] = []
  if (errors > 0) parts.push(errors === 1 ? '1 error' : `${errors} errors`)
  if (warnings > 0) parts.push(warnings === 1 ? '1 warning' : `${warnings} warnings`)
  return parts.join(', ')
}
