/**
 * Pure scanning helpers for Wisch markup: Liquid output/tag tokens, block
 * directives and the placeholder marks derived from the export gate's
 * placeholder diagnostics. No DOM access.
 */
import type { Diagnostic } from '../../diagnostics'

export interface LiquidToken {
  kind: 'output' | 'tag'
  /** Offset of the opening `{{` or `{%`. */
  from: number
  /** Offset just past the closing `}}` or `%}`. */
  to: number
  /** Trimmed content between the delimiters (without whitespace-control dashes). */
  content: string
  contentFrom: number
  contentTo: number
  /** First word of a tag, such as `for` or `endif`. */
  keyword?: string
  /** Leading dotted field path of an output tag, when it is a simple placeholder. */
  path?: string
  /** 1-based line in the full source. */
  line: number
}

export interface DirectiveToken {
  /** Full directive line, from the first non-indent character to the line end. */
  from: number
  to: number
  /** Directive name, or `undefined` for a closing `:::` fence. */
  name?: string
  nameFrom?: number
  nameTo?: number
  fenceFrom: number
  fenceTo: number
  attrsFrom?: number
  attrsTo?: number
  /** 1-based line in the full source. */
  line: number
}

/**
 * Offset (UTF-16 code units) of the first body line after a closed leading
 * `---` frontmatter block, or 0 without one. Mirrors `frontmatter::region` in
 * `crates/frontmatter`: a BOM is kept, the opening fence may be indented, and
 * only a `---` line indented no more than the opening fence closes the block.
 * CodeMirror needs this synchronously on every change, so it is not a core call.
 */
export function frontmatterBodyOffset(source: string): number {
  const firstEnd = source.indexOf('\n') === -1 ? source.length : source.indexOf('\n') + 1
  const first = source.slice(0, firstEnd)
  const fence = first.replace(/^\uFEFF/, '')
  if (fence.trim() !== '---') return 0
  const indent = fence.length - fence.trimStart().length
  let lineStart = firstEnd
  while (lineStart < source.length) {
    const newline = source.indexOf('\n', lineStart)
    const lineEnd = newline === -1 ? source.length : newline + 1
    const line = source.slice(lineStart, lineEnd)
    if (line.trim() === '---' && line.length - line.trimStart().length <= indent) return lineEnd
    lineStart = lineEnd
  }
  return 0
}

/** Offset of the first body line after a closed leading `---` frontmatter block, or 0. */
function bodyStartOffset(source: string): number {
  return frontmatterBodyOffset(source)
}

function lineStartsOf(source: string): number[] {
  const starts = [0]
  for (let i = 0; i < source.length; i++) {
    if (source.charCodeAt(i) === 10) starts.push(i + 1)
  }
  return starts
}

function lineAtOffset(starts: readonly number[], offset: number): number {
  let low = 0
  let high = starts.length - 1
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if (starts[mid] <= offset) low = mid
    else high = mid - 1
  }
  return low + 1
}

interface InnerRange {
  from: number
  to: number
}

/** Trims whitespace and Liquid whitespace-control dashes next to the delimiters. */
function innerRange(source: string, from: number, to: number): InnerRange {
  let start = from
  let end = to
  if (source[start] === '-') start++
  if (end > start && source[end - 1] === '-') end--
  while (start < end && /\s/.test(source[start])) start++
  while (end > start && /\s/.test(source[end - 1])) end--
  return { from: start, to: end }
}

function outputPath(content: string): string | undefined {
  const head = content.split('|', 1)[0].trim()
  const match = /^([A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)*)$/.exec(head)
  if (!match) return undefined
  const path = match[1]
  if (path === 'true' || path === 'false' || path === 'nil' || path === 'null') return undefined
  return path
}

/**
 * Finds Liquid `{{ ... }}` and `{% ... %}` tokens in the document body.
 * Frontmatter is skipped, as are the bodies of `{% raw %}` and
 * `{% comment %}` blocks. Unclosed delimiters are ignored.
 */
export function scanLiquid(source: string, start = bodyStartOffset(source)): LiquidToken[] {
  const tokens: LiquidToken[] = []
  const starts = lineStartsOf(source)
  let i = start

  while (i < source.length) {
    const openOutput = source.indexOf('{{', i)
    const openTag = source.indexOf('{%', i)
    if (openOutput === -1 && openTag === -1) break
    const output = openOutput !== -1 && (openTag === -1 || openOutput < openTag)
    const open = output ? openOutput : openTag
    const closeText = output ? '}}' : '%}'
    const close = source.indexOf(closeText, open + 2)
    if (close === -1) break
    const inner = innerRange(source, open + 2, close)
    const content = source.slice(inner.from, inner.to)
    const to = close + 2
    const line = lineAtOffset(starts, open)

    if (output) {
      tokens.push({
        kind: 'output',
        from: open,
        to,
        content,
        contentFrom: inner.from,
        contentTo: inner.to,
        path: outputPath(content),
        line,
      })
      i = to
      continue
    }

    const keyword = content.split(/\s+/, 1)[0]
    tokens.push({
      kind: 'tag',
      from: open,
      to,
      content,
      contentFrom: inner.from,
      contentTo: inner.to,
      keyword,
      line,
    })
    i = to

    if (keyword === 'raw' || keyword === 'comment') {
      // Liquid does not evaluate output inside raw or comment blocks.
      const endPattern = new RegExp(`\\{%-?\\s*end${keyword}\\b[\\s\\S]*?-?%\\}`)
      const rest = endPattern.exec(source.slice(to))
      if (rest) {
        const endFrom = to + rest.index
        const endTo = endFrom + rest[0].length
        const endLine = lineAtOffset(starts, endFrom)
        const endInner = innerRange(source, endFrom + 2, endTo - 2)
        tokens.push({
          kind: 'tag',
          from: endFrom,
          to: endTo,
          content: source.slice(endInner.from, endInner.to),
          contentFrom: endInner.from,
          contentTo: endInner.to,
          keyword: `end${keyword}`,
          line: endLine,
        })
        i = endTo
      }
    }
  }

  return tokens
}

const DIRECTIVE_LINE = /^([ \t]{0,3})(:{2,3})([A-Za-z][\w-]*)(\{[^}\n]*\})?.*$/
const DIRECTIVE_CLOSE = /^([ \t]{0,3})(:{3,})[ \t]*$/
const FENCE_LINE = /^[ \t]{0,3}(`{3,}|~{3,})/

/** Finds block directives (`::pagebreak`, `:::signatures`, `::signature{...}`, `:::`). */
export function scanDirectives(source: string): DirectiveToken[] {
  const tokens: DirectiveToken[] = []
  const bodyStart = bodyStartOffset(source)
  let fence: string | undefined
  let offset = 0

  for (const [index, raw] of source.split('\n').entries()) {
    const startOffset = offset
    offset += raw.length + 1
    if (startOffset < bodyStart) continue
    const text = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    const fenceMatch = FENCE_LINE.exec(text)
    if (fenceMatch) {
      const marker = fenceMatch[1][0]
      if (fence === undefined) fence = marker
      else if (fence === marker) fence = undefined
      continue
    }
    if (fence !== undefined) continue

    const closeMatch = DIRECTIVE_CLOSE.exec(text)
    if (closeMatch) {
      const indent = closeMatch[1].length
      const fenceFrom = startOffset + indent
      tokens.push({
        from: fenceFrom,
        to: startOffset + text.length,
        fenceFrom,
        fenceTo: fenceFrom + closeMatch[2].length,
        line: index + 1,
      })
      continue
    }

    const match = DIRECTIVE_LINE.exec(text)
    if (!match) continue
    const indent = match[1].length
    const fenceFrom = startOffset + indent
    const fenceTo = fenceFrom + match[2].length
    const nameFrom = fenceTo
    const nameTo = nameFrom + match[3].length
    const attrs = match[4]
    const attrsFrom = attrs ? nameTo : undefined
    const attrsTo = attrsFrom !== undefined ? attrsFrom + attrs.length : undefined
    const end = match[0].search(/[ \t]*$/)
    tokens.push({
      from: fenceFrom,
      to: startOffset + (end === -1 ? text.length : end),
      name: match[3],
      nameFrom,
      nameTo,
      fenceFrom,
      fenceTo,
      ...(attrsFrom !== undefined && attrsTo !== undefined ? { attrsFrom, attrsTo } : {}),
      line: index + 1,
    })
  }

  return tokens
}

export interface PlaceholderMark {
  from: number
  to: number
  status: 'blank' | 'unknown'
}

function placeholderDiagnostic(message: string): string | undefined {
  const match = /^(?:Placeholder|Unknown placeholder) "(.*?)"/.exec(message)
  return match?.[1]
}

/**
 * Maps placeholder diagnostics from `fillPlaceholders` (body-relative line
 * numbers) back onto the `{{ ... }}` tokens in the full source.
 */
export function placeholderMarks(
  source: string,
  bodyStartLine: number,
  diagnostics: readonly Diagnostic[],
): PlaceholderMark[] {
  const statuses = new Map<string, 'blank' | 'unknown'>()
  const bodyOffset = bodyStartLine - 1
  for (const diagnostic of diagnostics) {
    if (diagnostic.code !== 'blank-placeholder' && diagnostic.code !== 'unknown-placeholder') continue
    const location = diagnostic.location
    if (!location || !('line' in location)) continue
    const name = placeholderDiagnostic(diagnostic.message)
    if (name === undefined) continue
    const fileLine = location.line + bodyOffset
    statuses.set(`${fileLine}\u0000${name}`, diagnostic.code === 'blank-placeholder' ? 'blank' : 'unknown')
  }
  if (statuses.size === 0) return []

  const marks: PlaceholderMark[] = []
  for (const token of scanLiquid(source)) {
    if (token.kind !== 'output') continue
    const name = token.path ?? token.content.replace(/\s+/g, ' ').trim()
    const status = statuses.get(`${token.line}\u0000${name}`)
    if (status) marks.push({ from: token.from, to: token.to, status })
  }
  return marks
}
