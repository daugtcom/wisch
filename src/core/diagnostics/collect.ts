import { getDiagnosticInfo } from './registry'
import type { Diagnostic, DiagnosticLocation } from './types'

function locationKey(location: DiagnosticLocation | undefined): string {
  if (!location) return ''
  if ('line' in location) return `line:${location.line}:${location.column ?? ''}`
  if ('field' in location) return `field:${location.field}`
  return `file:${location.file}`
}

function diagnosticKey(diagnostic: Diagnostic): string {
  return [
    diagnostic.severity,
    diagnostic.code,
    diagnostic.message,
    diagnostic.source,
    locationKey(diagnostic.location),
    diagnostic.suggestion ?? '',
  ].join('\u0000')
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function locationRank(location: DiagnosticLocation | undefined): number {
  if (!location) return 3
  if ('line' in location) return 0
  if ('field' in location) return 1
  return 2
}

function compareLocations(
  a: DiagnosticLocation | undefined,
  b: DiagnosticLocation | undefined,
): number {
  const rank = locationRank(a) - locationRank(b)
  if (rank !== 0) return rank
  if (!a || !b) return 0
  if ('line' in a && 'line' in b) {
    if (a.line !== b.line) return a.line - b.line
    return (a.column ?? 0) - (b.column ?? 0)
  }
  if ('field' in a && 'field' in b) return compareStrings(a.field, b.field)
  if ('file' in a && 'file' in b) return compareStrings(a.file, b.file)
  return 0
}

function compareDiagnostics(a: Diagnostic, b: Diagnostic): number {
  if (a.severity !== b.severity) return a.severity === 'error' ? -1 : 1
  const location = compareLocations(a.location, b.location)
  if (location !== 0) return location
  const source = compareStrings(a.source, b.source)
  if (source !== 0) return source
  const code = compareStrings(a.code, b.code)
  if (code !== 0) return code
  const message = compareStrings(a.message, b.message)
  if (message !== 0) return message
  return compareStrings(a.suggestion ?? '', b.suggestion ?? '')
}

/**
 * Merges diagnostic lists, removes identical duplicates and sorts errors
 * before warnings, then by location.
 */
export function collect(...lists: Diagnostic[][]): Diagnostic[] {
  const seen = new Set<string>()
  const result: Diagnostic[] = []
  for (const list of lists) {
    for (const diagnostic of list) {
      const key = diagnosticKey(diagnostic)
      if (seen.has(key)) continue
      seen.add(key)
      result.push(diagnostic)
    }
  }
  return result.sort(compareDiagnostics)
}

/**
 * Whether a single diagnostic blocks PDF export. Warnings never block export;
 * errors do. Unknown codes default to blocking when their severity is `error`.
 */
export function isBlocking(diagnostic: Diagnostic): boolean {
  if (diagnostic.severity === 'warning') return false
  const info = getDiagnosticInfo(diagnostic.code)
  return info ? info.blocksExport : true
}

/** The single answer other modules ask before allowing PDF export. */
export function canExport(
  diagnostics: readonly Diagnostic[],
): { ok: true } | { ok: false; blocking: Diagnostic[] } {
  const blocking = diagnostics.filter(isBlocking)
  if (blocking.length === 0) return { ok: true }
  return { ok: false, blocking }
}
