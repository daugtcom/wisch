/**
 * Mapping between the PDF preview and the source editor.
 *
 * ## How click-to-jump works
 *
 * 1. **Markdown → Typst.** `markdownToTypst` records a `lineMap` from every
 *    Typst line in `/body.typ` back to the 1-based line of the filled Markdown
 *    body it came from (block, list item, code line, directive).
 * 2. **Typst lines → source lines.** The analysis also keeps `body`,
 *    `bodyStartLine` and the filled `markdown`. When Liquid output tags or
 *    control flow change the line count, `alignMarkdownLines` aligns filled
 *    Markdown lines with the original body lines (standalone Liquid tags are
 *    skipped, inline placeholders match `.*?`); otherwise lines map one-to-one
 *    and only `bodyStartLine` is added. This gives the full source line for
 *    each matched body line.
 * 3. **PDF text → body lines.** Every page's text runs (PDF.js
 *    `getTextContent()` with transforms in viewport pixels) are flattened in
 *    reading order into one whitespace-normalised string. Each mapped body
 *    line is stripped of Markdown syntax and searched for in that string from
 *    the previous match onward, which survives layout text (letterhead,
 *    footers) and line wrapping in the PDF. Unmatched lines (blank lines,
 *    syntax-only lines) are skipped. A match range gives `(page, y)` for
 *    synced scrolling.
 * 4. **Click → source.** A click on a page is hit-tested against the page's
 *    text-run boxes in viewport coordinates; the run and horizontal position
 *    give an offset into the flattened string, and the containing (or nearest)
 *    matched range gives the source line, which the editor selects and scrolls
 *    into view.
 *
 * The functions in this module are pure so the mapping is unit-testable
 * without PDF.js or a DOM.
 */
import type { PageTextItem, PageTextLayout } from '../render/preview'
import type { LineMap } from '../core-wasm'

export interface SourceTextLine {
  /** Full 1-based line in the document source. */
  line: number
  /** 1-based line in the filled Markdown body (what `lineMap` points at). */
  mdLine: number
  /** Plain text expected in the PDF for this line. */
  text: string
}

export interface MatchedLine {
  line: number
  mdLine: number
  /** Offsets in the flattened PDF text. */
  start: number
  end: number
}

export interface JumpRange extends MatchedLine {
  /** 0-based page index. */
  page: number
  /** Vertical centre of the matched text as a fraction of the page height. */
  y: number
}

export interface FlatPdfText {
  text: string
  /** For each page and text item, where its normalised text landed in `text`. */
  pages: Array<Array<{ start: number; end: number }>>
}

export interface JumpIndex {
  text: string
  pageItems: FlatPdfText['pages']
  ranges: JumpRange[]
}

export interface JumpSource {
  markdown: string
  body: string
  bodyStartLine: number
  lineMap: LineMap
}

export function normalizeSpace(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/**
 * Joins every page's text items into one normalised string in reading order
 * and records where each item landed. Items on the same visual line are joined
 * without a space when their boxes touch (styled runs followed by punctuation),
 * and with a space when a gap, whitespace or a new line separates them.
 */
export function flattenPdfText(pages: readonly PageTextLayout[]): FlatPdfText {
  let text = ''
  const offsets: FlatPdfText['pages'] = []
  let previous: { item: PageTextItem; raw: string; page: number } | undefined

  for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
    const layout = pages[pageIndex]
    const items: Array<{ start: number; end: number }> = []
    for (const item of layout.items) {
      const raw = item.str
      const normalised = normalizeSpace(raw)
      const needsSpace = normalised.length > 0 && text.length > 0 && !text.endsWith(' ') && (() => {
        if (!previous || previous.page !== pageIndex) return true
        const prev = previous.item
        if (/^\s/.test(raw) || /\s$/.test(previous.raw)) return true
        if (Math.abs(item.y - prev.y) > Math.min(item.height, prev.height) * 0.5) return true
        const gap = item.x - (prev.x + prev.width)
        return gap > Math.max(item.height, prev.height) * 0.15
      })()
      if (needsSpace) text += ' '
      const start = text.length
      if (normalised.length > 0) {
        text += normalised
        previous = { item, raw, page: pageIndex }
      }
      items.push({ start, end: text.length })
    }
    offsets.push(items)
  }

  return { text, pages: offsets }
}

/**
 * Index of the text run under (or nearest to) a point in viewport pixels, or
 * -1 when the page has no text.
 */
export function hitTestTextItem(layout: PageTextLayout, x: number, y: number): number {
  let best = -1
  let bestDistance = Infinity
  for (let index = 0; index < layout.items.length; index++) {
    const item = layout.items[index]
    if (item.str.trim() === '' || item.width <= 0 || item.height <= 0) continue
    const padX = item.height * 0.2
    const padY = item.height * 0.35
    const left = item.x - padX
    const right = item.x + item.width + padX
    const top = item.y - padY
    const bottom = item.y + item.height + padY
    const dx = x < left ? left - x : x > right ? x - right : 0
    const dy = y < top ? top - y : y > bottom ? y - bottom : 0
    // Squared distance to the box; ties inside a box break toward the centre.
    const cx = item.x + item.width / 2
    const cy = item.y + item.height / 2
    const distance = dx * dx + dy * dy + ((x - cx) ** 2 + (y - cy) ** 2) * 1e-6
    if (distance < bestDistance) {
      bestDistance = distance
      best = index
    }
  }
  return best
}

/** Offset into the flattened PDF text for a click at (x, y) in viewport pixels. */
export function textOffsetAtPoint(
  layout: PageTextLayout,
  pageItems: ReadonlyArray<{ start: number; end: number }>,
  x: number,
  y: number,
): number | undefined {
  const itemIndex = hitTestTextItem(layout, x, y)
  if (itemIndex === -1) return undefined
  const item = layout.items[itemIndex]
  const segment = pageItems[itemIndex]
  if (!item || !segment) return undefined
  const fraction = item.width > 0 ? Math.max(0, Math.min(1, (x - item.x) / item.width)) : 0
  return segment.start + Math.round(fraction * Math.max(0, segment.end - segment.start))
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  '#39': "'",
}

/**
 * Approximates the text a filled Markdown line puts into the PDF: drops block
 * and table syntax, keeps link and emphasis text, and resolves Markdown
 * escapes (which placeholder values and the converter both add).
 */
export function markdownLineText(line: string): string {
  let text = line.trim()
  if (text.length === 0) return ''
  // Lines that produce no body text of their own.
  if (/^`{3,}/.test(text) || /^~{3,}/.test(text)) return ''
  if (text.startsWith('::')) return ''
  if (/^\[[^\]]+\]:\s*\S+/.test(text)) return ''
  if (/^([-*_])(?:\s*\1){2,}\s*$/.test(text)) return ''
  if (/^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?$/.test(text)) return ''

  text = text.replace(/^(?:>\s?)+/, '')
  text = text.replace(/^#{1,6}\s+/, '').replace(/\s*\{#[^}]*\}\s*$/, '')
  text = text.replace(/^(?:[-*+]|\d+[.)])\s+/, '').replace(/^\[[ xX]\]\s+/, '')
  if (text.startsWith('|') || text.endsWith('|')) {
    text = text.replace(/^\|/, '').replace(/\|$/, '').replace(/\|/g, ' ')
  }
  // Images render as pictures only; their alt text is not printed.
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/!\[[^\]]*\]\[[^\]]*\]/g, ' ')
  text = text.replace(/\[\^[^\]]+\]/g, '')
  // Links keep their text; autolinks print their URL.
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1')
  text = text.replace(/<((?:https?|mailto):[^>\s]+)>/g, '$1')
  // Inline code, emphasis and strikethrough markers.
  text = text.replace(/`+([^`]*)`+/g, '$1')
  text = text.replace(/\*\*?|~~/g, '')
  text = text.replace(/(^|[\s(])_([^_]+)_(?=$|[\s).,;:!?])/g, '$1$2')
  // Hard line break backslash, then Markdown backslash escapes.
  text = text.replace(/\\$/, '')
  text = text.replace(/\\([!-/:-@[-`{-~])/g, '$1')
  text = text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, name: string) => {
    const lower = name.toLowerCase()
    if (lower in ENTITIES) return ENTITIES[lower]
    const code = lower.startsWith('#x')
      ? Number.parseInt(lower.slice(2), 16)
      : lower.startsWith('#')
        ? Number.parseInt(lower.slice(1), 10)
        : Number.NaN
    return Number.isFinite(code) ? String.fromCodePoint(code) : match
  })
  return normalizeSpace(text)
}

const LIQUID_LINE = /^\s*(?:\{%-?[\s\S]*?-?%\}|\{##[\s\S]*?##\})\s*$/
const LIQUID_OUTPUT = /\{\{[\s\S]*?\}\}|\{%-?\s*echo\b[\s\S]*?%\}/g

function isLiquidControlLine(line: string): boolean {
  if (!LIQUID_LINE.test(line)) return false
  const match = /\{%-?\s*([a-zA-Z_][\w-]*)/.exec(line)
  return !match || match[1] !== 'echo'
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const patternCache = new Map<string, RegExp>()

/** A source line as a pattern where each Liquid output tag may print anything. */
function liquidLinePattern(line: string): RegExp {
  const trimmed = line.trim()
  const cached = patternCache.get(trimmed)
  if (cached) return cached
  let pattern = ''
  let last = 0
  for (const match of trimmed.matchAll(LIQUID_OUTPUT)) {
    pattern += escapeRegExp(trimmed.slice(last, match.index))
    pattern += '.*?'
    last = match.index + match[0].length
  }
  pattern += escapeRegExp(trimmed.slice(last))
  const regexp = new RegExp(`^${pattern}$`)
  if (patternCache.size > 500) patternCache.clear()
  patternCache.set(trimmed, regexp)
  return regexp
}

function sourceLineMatches(sourceLine: string, filledLine: string): boolean {
  const source = sourceLine.trim()
  if (source === filledLine) return true
  if (filledLine === '') return false
  return liquidLinePattern(sourceLine).test(filledLine)
}

/**
 * Maps each line of the filled Markdown body to its 1-based full source line.
 * When the filled body has the same number of lines as the source body
 * (inline placeholders only), this is just `bodyStartLine + index`. Otherwise
 * standalone Liquid control tags are skipped and filled lines are matched
 * against source lines with placeholder patterns; repeated output from a loop
 * maps to the loop body line it came from.
 */
export function alignMarkdownLines(sourceBody: string, filledMarkdown: string, bodyStartLine: number): number[] {
  const sourceLines = sourceBody.split(/\r?\n/)
  const filledLines = filledMarkdown.split(/\r?\n/)
  if (sourceLines.length === filledLines.length) {
    return filledLines.map((_, index) => bodyStartLine + index)
  }

  const result: number[] = []
  let i = 0
  let j = 0
  let last = 0
  while (j < filledLines.length) {
    if (i >= sourceLines.length) {
      result[j] = bodyStartLine + last
      j++
      continue
    }
    if (isLiquidControlLine(sourceLines[i])) {
      i++
      continue
    }
    const filled = filledLines[j].trim()
    if (sourceLineMatches(sourceLines[i], filled)) {
      last = i
      result[j] = bodyStartLine + i
      i++
      j++
      continue
    }
    // The next source line that matches may be a few lines ahead when a
    // source line produced no output (control blocks, blank lines).
    let found = -1
    const limit = Math.min(sourceLines.length, i + 16)
    for (let k = i + 1; k < limit; k++) {
      if (isLiquidControlLine(sourceLines[k])) continue
      if (sourceLineMatches(sourceLines[k], filled)) {
        found = k
        break
      }
    }
    if (found !== -1) {
      i = found
      continue
    }
    // No matching source line ahead: loop output repeating an earlier line, or
    // text generated by the template. Point at the last source line used.
    result[j] = bodyStartLine + last
    j++
  }
  return result
}

/** Ordered plain-text lines of the body that the converter emitted, with their full source lines. */
export function sourceTextLines(source: JumpSource): SourceTextLine[] {
  const mdLines = source.markdown.split(/\r?\n/)
  const sourceLines = alignMarkdownLines(source.body, source.markdown, source.bodyStartLine)
  const seen = new Set<number>()
  const lines: SourceTextLine[] = []
  for (const mdLine of Object.values(source.lineMap)) {
    if (seen.has(mdLine)) continue
    seen.add(mdLine)
    const text = markdownLineText(mdLines[mdLine - 1] ?? '')
    if (!text) continue
    lines.push({ line: sourceLines[mdLine - 1] ?? source.bodyStartLine + mdLine - 1, mdLine, text })
  }
  return lines
}

function findFrom(text: string, needle: string, from: number): { start: number; end: number } | undefined {
  const exact = text.indexOf(needle, from)
  if (exact !== -1) return { start: exact, end: exact + needle.length }
  // Small mismatches late in a line (an entity, a dropped marker) still map
  // through the longest leading words that do appear.
  let cut = needle.length
  while (cut > 8) {
    cut = needle.lastIndexOf(' ', cut - 1)
    if (cut < 8) break
    const prefix = needle.slice(0, cut)
    const at = text.indexOf(prefix, from)
    if (at !== -1) return { start: at, end: at + prefix.length }
  }
  return undefined
}

/** Finds each source line's text in the flattened PDF text, in order. */
export function matchSourceLines(docText: string, lines: readonly SourceTextLine[]): MatchedLine[] {
  const matches: MatchedLine[] = []
  let cursor = 0
  for (const line of lines) {
    const needle = normalizeSpace(line.text)
    if (!needle) continue
    const found = findFrom(docText, needle, cursor)
    if (!found) continue
    matches.push({ line: line.line, mdLine: line.mdLine, start: found.start, end: found.end })
    cursor = found.end
  }
  return matches
}

function locateRange(
  match: MatchedLine,
  pageItems: FlatPdfText['pages'],
  pages: readonly PageTextLayout[],
): JumpRange {
  let pageIndex = 0
  let itemIndex = -1
  let bestStart = -1
  let firstItem:
    | { page: number; item: number }
    | undefined
  for (let p = 0; p < pageItems.length; p++) {
    const items = pageItems[p]
    for (let i = 0; i < items.length; i++) {
      const segment = items[i]
      if (segment.end <= segment.start) continue
      if (!firstItem) firstItem = { page: p, item: i }
      if (segment.start <= match.start && segment.start > bestStart) {
        bestStart = segment.start
        pageIndex = p
        itemIndex = i
      }
    }
  }
  if (itemIndex === -1 && firstItem) {
    pageIndex = firstItem.page
    itemIndex = firstItem.item
  }
  const layout = pages[pageIndex]
  const item = layout?.items[itemIndex]
  const y = layout && item && layout.height > 0
    ? (item.y + item.height / 2) / layout.height
    : 0
  return { ...match, page: pageIndex, y: Math.max(0, Math.min(1, y)) }
}

export function buildJumpIndex(source: JumpSource, pages: readonly PageTextLayout[]): JumpIndex {
  const flat = flattenPdfText(pages)
  const matched = matchSourceLines(flat.text, sourceTextLines(source))
  const ranges = matched.map(match => locateRange(match, flat.pages, pages))
  return { text: flat.text, pageItems: flat.pages, ranges }
}

/**
 * The matched range under a text offset. Clicks on unmatched layout text or
 * on syntax the text matcher skipped (table rows, signature blocks) map to the
 * closest matched line above them, or to the first line when there is none.
 */
export function findRangeAtOffset(ranges: readonly JumpRange[], offset: number): JumpRange | undefined {
  if (ranges.length === 0) return undefined
  let preceding = ranges[0]
  for (const range of ranges) {
    if (offset >= range.start && offset < range.end) return range
    if (range.end <= offset || range.start <= offset) preceding = range
    else break
  }
  return preceding
}

/** The matched range for a source line, or the nearest matched line when it has none. */
export function findRangeForSourceLine(ranges: readonly JumpRange[], line: number): JumpRange | undefined {
  if (ranges.length === 0) return undefined
  let best = ranges[0]
  let bestDistance = Infinity
  for (const range of ranges) {
    if (range.line === line) return range
    const distance = Math.abs(range.line - line)
    if (distance < bestDistance) {
      bestDistance = distance
      best = range
    }
  }
  return best
}

/** Source line clicked at (x, y) in viewport pixels on a page of `index`. */
export function sourceLineAtPoint(index: JumpIndex, layout: PageTextLayout, page: number, x: number, y: number): number | undefined {
  const pageItems = index.pageItems[page]
  if (!pageItems) return undefined
  const offset = textOffsetAtPoint(layout, pageItems, x, y)
  if (offset === undefined) return undefined
  return findRangeAtOffset(index.ranges, offset)?.line
}
