import type { Text } from '@codemirror/state'
import type { Problem } from '../preview-source'

export interface LintProblem {
  from: number
  to: number
  severity: 'error' | 'warning'
  message: string
}

export interface Span {
  from: number
  to: number
}

/** Editor range for a problem with a 1-based source line; lines are clamped to the document. */
export function problemSpan(doc: Text, line: number | undefined): Span | null {
  if (line === undefined || !Number.isFinite(line)) return null
  const number = Math.min(Math.max(1, Math.trunc(line)), doc.lines)
  const reportLine = doc.line(number)
  const indent = reportLine.text.length - reportLine.text.trimStart().length
  const from = reportLine.from + indent
  const to = reportLine.to
  if (from >= to) return { from: reportLine.to, to: reportLine.to }
  return { from, to }
}

/** Converts document problems to CodeMirror lint diagnostics at their source lines. */
export function lintProblems(doc: Text, problems: readonly Problem[]): LintProblem[] {
  const result: LintProblem[] = []
  for (const problem of problems) {
    const span = problemSpan(doc, problem.line)
    if (!span) continue
    result.push({
      from: span.from,
      to: span.to,
      severity: problem.severity,
      message: problem.message,
    })
  }
  return result
}

/** The smallest single range covering the difference between two versions of a text. */
export function changedRange(before: string, after: string): Span | null {
  if (before === after) return null
  let start = 0
  const max = Math.min(before.length, after.length)
  while (start < max && before.charCodeAt(start) === after.charCodeAt(start)) start++
  let beforeEnd = before.length
  let afterEnd = after.length
  while (
    beforeEnd > start &&
    afterEnd > start &&
    before.charCodeAt(beforeEnd - 1) === after.charCodeAt(afterEnd - 1)
  ) {
    beforeEnd--
    afterEnd--
  }
  if (afterEnd <= start) {
    // A pure deletion still needs a visible range in the new text.
    const from = Math.min(start, after.length)
    if (from === 0) return after.length > 0 ? { from: 0, to: Math.min(1, after.length) } : null
    return { from: from - 1, to: from }
  }
  return { from: start, to: afterEnd }
}
