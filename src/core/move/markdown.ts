import type { Definition, ImageReference, Link, LinkReference, Root } from 'mdast'
import remarkDirective from 'remark-directive'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'

/** One URL destination in a Markdown body, with its byte span and 1-based body line. */
export interface UrlOccurrence {
  /** Offset of the first destination byte in the body. */
  start: number
  /** Offset just past the last destination byte in the body. */
  end: number
  /** Destination exactly as written. */
  url: string
  /** 1-based line of the reference in the body. */
  line: number
}

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkDirective)

type WalkNode = {
  type: string
  children?: WalkNode[]
  position?: {
    start?: { line?: number; offset?: number }
    end?: { offset?: number }
  }
}

function walk(node: unknown, visit: (node: WalkNode) => void): void {
  if (typeof node !== 'object' || node === null) return
  const current = node as WalkNode
  if (typeof current.type !== 'string') return
  visit(current)
  if (Array.isArray(current.children)) {
    for (const child of current.children) walk(child, visit)
  }
}

function lineOf(node: WalkNode): number {
  return node.position?.start?.line ?? 1
}

function nodeSpan(body: string, node: WalkNode): { base: number; raw: string } | null {
  const start = node.position?.start?.offset
  const end = node.position?.end?.offset
  if (typeof start !== 'number' || typeof end !== 'number' || end < start) return null
  return { base: start, raw: body.slice(start, end) }
}

/** Finds the `]` matching the `[` at `openIndex`, respecting escapes and nesting. */
function findClosingBracket(raw: string, openIndex: number): number {
  let depth = 0
  for (let i = openIndex; i < raw.length; i++) {
    const char = raw[i]
    if (char === '\\') {
      i++
      continue
    }
    if (char === '[') depth++
    else if (char === ']') {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

/** Parses a link destination starting at or after `pos`; returns its span inside `raw`. */
function parseDestination(raw: string, pos: number): { start: number; end: number } | null {
  let i = pos
  while (i < raw.length && /\s/.test(raw[i])) i++
  if (i >= raw.length) return null

  if (raw[i] === '<') {
    const start = i + 1
    i++
    while (i < raw.length) {
      const char = raw[i]
      if (char === '\\') {
        i += 2
        continue
      }
      if (char === '>') return { start, end: i }
      if (char === '\n') return null
      i++
    }
    return null
  }

  const start = i
  let depth = 0
  while (i < raw.length) {
    const char = raw[i]
    if (char === '\\') {
      i += 2
      continue
    }
    if (char === '(') {
      depth++
      i++
      continue
    }
    if (char === ')') {
      if (depth === 0) break
      depth--
      i++
      continue
    }
    if (/\s/.test(char)) break
    i++
  }
  if (i === start) return null
  return { start, end: i }
}

function inlineOccurrence(body: string, node: WalkNode, kind: 'image' | 'link'): UrlOccurrence | null {
  const span = nodeSpan(body, node)
  if (!span) return null
  const { base, raw } = span
  const expectedFirst = kind === 'image' ? '!' : '['
  if (raw[0] !== expectedFirst) return null
  const openBracket = kind === 'image' ? 1 : 0
  if (raw[openBracket] !== '[') return null
  const close = findClosingBracket(raw, openBracket)
  if (close === -1 || raw[close + 1] !== '(') return null
  const destination = parseDestination(raw, close + 2)
  if (!destination) return null
  return {
    start: base + destination.start,
    end: base + destination.end,
    url: raw.slice(destination.start, destination.end),
    line: lineOf(node),
  }
}

function definitionOccurrence(body: string, node: WalkNode, line: number): UrlOccurrence | null {
  const span = nodeSpan(body, node)
  if (!span) return null
  const { base, raw } = span
  if (raw[0] !== '[') return null
  const close = findClosingBracket(raw, 0)
  if (close === -1 || raw[close + 1] !== ':') return null
  const destination = parseDestination(raw, close + 2)
  if (!destination) return null
  return {
    start: base + destination.start,
    end: base + destination.end,
    url: raw.slice(destination.start, destination.end),
    line,
  }
}

function collectDefinitions(tree: Root): Map<string, Definition> {
  const definitions = new Map<string, Definition>()
  walk(tree, node => {
    if (node.type !== 'definition') return
    const definition = node as unknown as Definition
    if (!definitions.has(definition.identifier)) {
      definitions.set(definition.identifier, definition)
    }
  })
  return definitions
}

/** Image destinations in a body: inline images and definitions used by image references. */
export function findMediaOccurrences(body: string): UrlOccurrence[] {
  const tree = parser.parse(body) as Root
  const definitions = collectDefinitions(tree)
  const occurrences: UrlOccurrence[] = []
  const seenDefinitions = new Set<string>()

  walk(tree, node => {
    if (node.type === 'image') {
      const occurrence = inlineOccurrence(body, node, 'image')
      if (occurrence) occurrences.push(occurrence)
      return
    }
    if (node.type !== 'imageReference') return
    const reference = node as unknown as ImageReference
    if (seenDefinitions.has(reference.identifier)) return
    const definition = definitions.get(reference.identifier)
    if (!definition) return
    seenDefinitions.add(reference.identifier)
    const occurrence = definitionOccurrence(body, definition as unknown as WalkNode, lineOf(node))
    if (occurrence) occurrences.push(occurrence)
  })
  return occurrences
}

/** Link destinations in a body: inline links and definitions used by link references. */
export function findLinkOccurrences(body: string): UrlOccurrence[] {
  const tree = parser.parse(body) as Root
  const definitions = collectDefinitions(tree)
  const occurrences: UrlOccurrence[] = []
  const seenDefinitions = new Set<string>()

  walk(tree, node => {
    if (node.type === 'link') {
      const occurrence = inlineOccurrence(body, node as unknown as Link & WalkNode, 'link')
      if (occurrence) occurrences.push(occurrence)
      return
    }
    if (node.type !== 'linkReference') return
    const reference = node as unknown as LinkReference
    if (seenDefinitions.has(reference.identifier)) return
    const definition = definitions.get(reference.identifier)
    if (!definition) return
    seenDefinitions.add(reference.identifier)
    const occurrence = definitionOccurrence(body, definition as unknown as WalkNode, lineOf(node))
    if (occurrence) occurrences.push(occurrence)
  })
  return occurrences
}

/** Applies non-overlapping replacements to `text`. */
export function applyReplacements(
  text: string,
  replacements: readonly { start: number; end: number; text: string }[],
): string {
  if (replacements.length === 0) return text
  const sorted = [...replacements].sort((a, b) => b.start - a.start)
  let out = text
  let lastStart = Infinity
  for (const replacement of sorted) {
    if (replacement.end > lastStart) continue
    out = out.slice(0, replacement.start) + replacement.text + out.slice(replacement.end)
    lastStart = replacement.start
  }
  return out
}
