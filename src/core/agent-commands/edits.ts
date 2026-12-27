import { currentCore, type FieldPath } from '../../core-wasm'
import type { AgentError } from './types'

export type EditResult =
  | { ok: true; source: string }
  | { ok: false; error: AgentError }

/** True for JSON values an agent may set in frontmatter. */
export function isJsonValue(value: unknown): boolean {
  if (value === null) return true
  const type = typeof value
  if (type === 'string' || type === 'boolean') return true
  if (type === 'number') return Number.isFinite(value as number)
  if (Array.isArray(value)) return value.every(isJsonValue)
  if (type === 'object') {
    const proto = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null) return false
    return Object.values(value as Record<string, unknown>).every(isJsonValue)
  }
  return false
}

export function splitFieldPath(field: string): string[] | null {
  const segments = field.split('.')
  if (segments.some(segment => !segment || ['__proto__', 'constructor', 'prototype'].includes(segment))) return null
  return segments
}

/** A numeric key is an array index only when its parent is an array. */
export function typedFieldPath(data: Record<string, unknown>, segments: string[]): FieldPath {
  let current: unknown = data
  return segments.map(segment => {
    const part = Array.isArray(current) && /^(0|[1-9]\d*)$/.test(segment) ? Number(segment) : segment
    current = current !== null && typeof current === 'object' && Object.hasOwn(current, part)
      ? (current as Record<string, unknown>)[part]
      : undefined
    return part
  })
}

/** Agent edits require both the input and result to pass document validation. */
export function setFrontmatterField(
  source: string,
  filename: string,
  field: string,
  value: unknown,
): EditResult {
  const segments = splitFieldPath(field)
  if (!segments) return { ok: false, error: { code: 'invalid-input', message: `Invalid field path '${field}'.` } }
  if (!isJsonValue(value)) {
    return { ok: false, error: { code: 'invalid-input', message: 'value must be a JSON value.' } }
  }

  const core = currentCore()
  const parsed = core.parseDocument(source, filename)
  const before = parsed.diagnostics.find(d => d.severity === 'error')
  if (before) return { ok: false, error: { code: 'invalid-source', message: `Source document is invalid: ${before.message}` } }

  const edit = core.setFieldValue(source, typedFieldPath(parsed.data, segments), { value })
  if (edit.error) return { ok: false, error: { code: 'invalid-source', message: edit.error } }
  const after = core.parseDocument(edit.source, filename).diagnostics.find(d => d.severity === 'error')
  if (after) return { ok: false, error: { code: 'invalid-source', message: `Resulting document is invalid: ${after.message}` } }
  return { ok: true, source: edit.source }
}

/** Replaces one exact occurrence (or the only one) of `find` in `source`. */
export function replaceExactText(
  source: string,
  find: string,
  replace: string,
  occurrence?: number,
): { ok: true; source: string; replaced: number } | { ok: false; error: AgentError } {
  if (typeof find !== 'string' || find.length === 0) {
    return { ok: false, error: { code: 'invalid-input', message: 'find must be a non-empty string.' } }
  }
  if (typeof replace !== 'string') {
    return { ok: false, error: { code: 'invalid-input', message: 'replace must be a string.' } }
  }
  if (occurrence !== undefined) {
    if (!Number.isInteger(occurrence) || occurrence < 1) {
      return { ok: false, error: { code: 'invalid-input', message: 'occurrence must be a positive integer.' } }
    }
  }

  const positions: number[] = []
  let from = 0
  while (from <= source.length) {
    const index = source.indexOf(find, from)
    if (index === -1) break
    positions.push(index)
    from = index + find.length
  }

  if (positions.length === 0) {
    return { ok: false, error: { code: 'not-found', message: `Text '${find}' was not found.` } }
  }
  if (occurrence === undefined && positions.length > 1) {
    return {
      ok: false,
      error: {
        code: 'ambiguous',
        message: `Text '${find}' occurs ${positions.length} times; pass occurrence to choose one.`,
        count: positions.length,
      },
    }
  }
  if (occurrence !== undefined && occurrence > positions.length) {
    return {
      ok: false,
      error: {
        code: 'not-found',
        message: `Occurrence ${occurrence} was not found; the text occurs ${positions.length} time(s).`,
      },
    }
  }

  const target = occurrence === undefined ? positions[0] : positions[occurrence - 1]
  const next = source.slice(0, target) + replace + source.slice(target + find.length)
  return { ok: true, source: next, replaced: 1 }
}
