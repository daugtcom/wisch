import {
  isScalar,
  parseDocument as parseYamlDocument,
  stringify as stringifyYaml,
  type Document,
} from 'yaml'
import { parseDocument } from '../frontmatter'
import { splitLines } from '../frontmatter/parse'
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

function newlineOf(source: string): string {
  return source.includes('\r\n') ? '\r\n' : '\n'
}

function ensureTrailingNewline(text: string, newline: string): string {
  if (text.endsWith('\n')) return text
  return text + newline
}

function nestedValue(segments: string[], value: unknown): unknown {
  let current: unknown = value
  for (let i = segments.length - 1; i >= 0; i--) {
    current = { [segments[i]]: current }
  }
  return current
}

function parseFieldPath(field: string): string[] | AgentError {
  if (typeof field !== 'string' || field.length === 0) {
    return { code: 'invalid-input', message: 'field must be a non-empty dotted path.' }
  }
  const segments = field.split('.')
  if (segments.some(segment => segment.length === 0)) {
    return { code: 'invalid-input', message: `Invalid field path '${field}'.` }
  }
  if (segments.some(segment => segment === '__proto__' || segment === 'constructor' || segment === 'prototype')) {
    return { code: 'invalid-input', message: `Invalid field path '${field}'.` }
  }
  return segments
}

function scalarYaml(value: string | number | boolean | null): string | null {
  const text = stringifyYaml(value, { lineWidth: 0 }).trimEnd()
  if (!text || text.includes('\n') || text.includes('\r')) return null
  return text
}

function parseYamlOrError(text: string): Document | AgentError {
  const doc = parseYamlDocument(text)
  if (doc.errors.length > 0) {
    return {
      code: 'invalid-source',
      message: doc.errors[0]?.message?.split('\n')[0] ?? 'Frontmatter is not valid YAML.',
    }
  }
  return doc
}

/**
 * Sets one frontmatter value at a dotted path. Existing scalar values are
 * spliced into the exact source bytes so comments, other fields and body bytes
 * stay untouched; structural changes use the YAML document round-trip.
 */
export function setFrontmatterField(
  source: string,
  filename: string,
  field: string,
  value: unknown,
): EditResult {
  const segments = parseFieldPath(field)
  if (!Array.isArray(segments)) return { ok: false, error: segments }
  if (!isJsonValue(value)) {
    return { ok: false, error: { code: 'invalid-input', message: 'value must be a JSON value.' } }
  }

  const parsed = parseDocument(source, filename)
  if (parsed.diagnostics.some(d => d.severity === 'error')) {
    const first = parsed.diagnostics.find(d => d.severity === 'error')
    return {
      ok: false,
      error: {
        code: 'invalid-source',
        message: first ? `Source document is invalid: ${first.message}` : 'Source document is invalid.',
      },
    }
  }

  const lines = splitLines(source)
  const hasOpening = lines.length > 0 && lines[0].text.trim() === '---'
  const newline = newlineOf(source)
  let closingIndex = -1
  if (hasOpening) {
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].text.trim() === '---') {
        closingIndex = i
        break
      }
    }
    if (closingIndex === -1) {
      return { ok: false, error: { code: 'invalid-source', message: 'Frontmatter has no closing delimiter.' } }
    }
  }

  let newSource: string
  if (!hasOpening || closingIndex === -1) {
    const yamlText = ensureTrailingNewline(
      stringifyYaml(nestedValue(segments, value), { lineWidth: 0 }).replace(/\r?\n/g, newline),
      newline,
    )
    newSource = `---${newline}${yamlText}---${newline}${source}`
  } else {
    const prefix = source.slice(0, lines[1].startOffset)
    const frontmatterText = source.slice(lines[1].startOffset, lines[closingIndex].startOffset)
    const closingRaw = source.slice(lines[closingIndex].startOffset, lines[closingIndex].endOffset)
    const body = source.slice(lines[closingIndex].endOffset)

    let newFrontmatter: string
    if (frontmatterText.trim() === '') {
      newFrontmatter = ensureTrailingNewline(
        stringifyYaml(nestedValue(segments, value), { lineWidth: 0 }).replace(/\r?\n/g, newline),
        newline,
      )
    } else {
      const doc = parseYamlOrError(frontmatterText)
      if (!('contents' in doc)) return { ok: false, error: doc }

      let spliced: string | null = null
      const primitive = value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
      if (primitive) {
        const node = doc.getIn(segments, true) as unknown
        if (isScalar(node) && Array.isArray(node.range)) {
          const serialized = scalarYaml(value as string | number | boolean | null)
          const [start, valueEnd] = node.range
          if (
            serialized !== null &&
            typeof start === 'number' &&
            typeof valueEnd === 'number' &&
            start >= 0 &&
            valueEnd >= start &&
            valueEnd <= frontmatterText.length
          ) {
            spliced =
              frontmatterText.slice(0, start) +
              serialized +
              frontmatterText.slice(valueEnd)
          }
        }
      }

      if (spliced !== null) {
        newFrontmatter = spliced
      } else {
        try {
          if (doc.contents === null || typeof doc.contents !== 'object' || Array.isArray(doc.contents)) {
            // Comment-only or empty frontmatter has no map node to edit.
            const existing = parsed.data as Record<string, unknown>
            const baseDoc = parseYamlDocument(stringifyYaml(existing))
            baseDoc.setIn(segments, value)
            newFrontmatter = baseDoc.toString({ lineWidth: 0 })
          } else {
            doc.setIn(segments, value)
            newFrontmatter = doc.toString({ lineWidth: 0 })
          }
        } catch (error) {
          return {
            ok: false,
            error: {
              code: 'invalid-source',
              message: error instanceof Error ? error.message : 'Could not set the field.',
            },
          }
        }
        if (newline === '\r\n') newFrontmatter = newFrontmatter.replace(/\r?\n/g, '\r\n')
        newFrontmatter = ensureTrailingNewline(newFrontmatter, newline)
      }
    }
    newSource = prefix + newFrontmatter + closingRaw + body
  }

  const check = parseDocument(newSource, filename)
  if (check.diagnostics.some(d => d.severity === 'error')) {
    const first = check.diagnostics.find(d => d.severity === 'error')
    return {
      ok: false,
      error: {
        code: 'invalid-source',
        message: first
          ? `Resulting document is invalid: ${first.message}`
          : 'Resulting document is invalid.',
      },
    }
  }
  return { ok: true, source: newSource }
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

/** Adds `template: <name>` to a copied template source, preserving its other bytes. */
export function addTemplateField(source: string, template: string): string {
  const newline = newlineOf(source)
  const value = stringifyYaml(template, { lineWidth: 0 }).trimEnd()
  const lines = splitLines(source)
  const hasOpening = lines.length > 0 && lines[0].text.trim() === '---'
  if (hasOpening) {
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].text.trim() === '---') {
        const parsed = parseDocument(source, 'template.md')
        if (parsed.data.template === template) return source
        const at = lines[i].startOffset
        return `${source.slice(0, at)}template: ${value}${newline}${source.slice(at)}`
      }
    }
  }
  return `---${newline}template: ${value}${newline}---${newline}${source}`
}
