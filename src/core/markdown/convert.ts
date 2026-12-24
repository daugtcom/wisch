import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkDirective from 'remark-directive'
import type {
  Blockquote,
  Code,
  Definition,
  Delete,
  Emphasis,
  FootnoteDefinition,
  FootnoteReference,
  Heading,
  Image,
  InlineCode,
  Link,
  LinkReference,
  ImageReference,
  List,
  ListItem,
  Paragraph,
  PhrasingContent,
  Root,
  RootContent,
  Strong,
  Table,
  TableCell,
  Text,
} from 'mdast'

export type Diagnostic = {
  severity: 'error' | 'warning'
  code: string
  message: string
  line?: number
}

/** Maps a 1-based Typst output line to the 1-based Markdown body line it came from. */
export type LineMap = Map<number, number>

export type MarkdownToTypstResult = {
  typst: string
  diagnostics: Diagnostic[]
  lineMap: LineMap
}

/**
 * Internal markers placed before block output while rendering, carrying the
 * Markdown line the following text came from. They are stripped from `typst`
 * and turned into `lineMap` at the end. NUL cannot appear in Markdown text in
 * practice and keeps the markers out of the way of Typst syntax.
 */
const LINE_MARK_START = '\u0000'

function lineMark(line: number): string {
  return `${LINE_MARK_START}${line}${LINE_MARK_START}`
}

/** Prefixes each line of `text` with a marker pointing `step` lines apart from `startLine`. */
function markLines(text: string, startLine: number, step = 1): string {
  return text
    .split('\n')
    .map((line, index) => `${lineMark(startLine + index * step)}${line}`)
    .join('\n')
}

/** Strips markers from rendered Typst and records which Markdown line each Typst line came from. */
function extractLineMap(marked: string): { typst: string; lineMap: LineMap } {
  const out: string[] = []
  const lineMap: LineMap = new Map()
  let line = 1
  let current: number | undefined
  let pending: number | undefined
  let hasContent = false

  const write = (text: string) => {
    for (const ch of text) {
      if (ch === '\n') {
        out.push(ch)
        line++
        hasContent = false
        pending = undefined
        continue
      }
      if (!hasContent && ch !== ' ' && ch !== '\t') {
        const source = pending ?? current
        if (source !== undefined) lineMap.set(line, source)
        current = source
        pending = undefined
        hasContent = true
      }
      out.push(ch)
    }
  }

  let last = 0
  let search = 0
  while (search < marked.length) {
    const start = marked.indexOf(LINE_MARK_START, search)
    if (start === -1) break
    const end = marked.indexOf(LINE_MARK_START, start + 1)
    if (end === -1) break
    const digits = marked.slice(start + 1, end)
    search = end + 1
    if (!/^\d+$/.test(digits)) continue
    write(marked.slice(last, start))
    if (!hasContent) pending = Number(digits)
    last = end + 1
  }
  write(marked.slice(last))
  return { typst: out.join(''), lineMap }
}

type ContainerDirective = Extract<RootContent, { type: 'containerDirective' }>
type LeafDirective = Extract<RootContent, { type: 'leafDirective' }>
type TextDirective = Extract<PhrasingContent, { type: 'textDirective' }>

type Context = {
  diagnostics: Diagnostic[]
  labels: Set<string>
  seenLabels: Set<string>
  footnotes: Map<string, FootnoteDefinition>
  definitions: Map<string, Definition>
  activeFootnotes: Set<string>
}

type WalkNode = {
  type: string
  children?: WalkNode[]
}

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkDirective)

const ALWAYS_ESCAPED = new Set([
  '\\',
  '#',
  '$',
  '*',
  '_',
  '`',
  '<',
  '>',
  '@',
  '[',
  ']',
  '~',
  // `//` and `/*` start comments in Typst markup.
  '/',
])

/** Valid Typst heading label: starts with alphanumeric/underscore, then letters digits dots colons hyphens. */
const VALID_LABEL_RE = /^[A-Za-z0-9_][A-Za-z0-9_.:-]*$/

/** Valid Typst label: starts with alphanumeric/underscore, then letters digits dots colons hyphens. */
function isValidLabel(label: string): boolean {
  return VALID_LABEL_RE.test(label)
}

function lineOf(node: { position?: { start?: { line?: number } } }): number {
  return node.position?.start?.line ?? 1
}

function report(
  ctx: Context,
  severity: Diagnostic['severity'],
  code: string,
  message: string,
  node: { position?: { start?: { line?: number } } },
): void {
  ctx.diagnostics.push({ severity, code, message, line: lineOf(node) })
}

function escapeTypstSegment(text: string, lineStart: boolean): string {
  let enumDot = -1
  if (lineStart) {
    const match = /^\d+\./.exec(text)
    if (match) enumDot = match[0].length - 1
  }

  let out = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ALWAYS_ESCAPED.has(ch)) {
      out += `\\${ch}`
    } else if (
      lineStart &&
      i === 0 &&
      (ch === '=' || ch === '-' || ch === '+' || ch === '/')
    ) {
      out += `\\${ch}`
    } else if (i === enumDot) {
      out += `\\${ch}`
    } else if (ch === '-' && text[i + 1] === '-') {
      // `--` and `---` would become en and em dashes.
      out += '-\\'
    } else if (ch === '.' && text.startsWith('..', i + 1)) {
      // `...` would become an ellipsis.
      out += '.\\'
    } else {
      out += ch
    }
  }
  return out
}

function escapeText(value: string, lineStart: boolean): string {
  const lines = value.replace(/\r\n?/g, '\n').split('\n')
  return lines
    .map((line, index) => escapeTypstSegment(line, index === 0 ? lineStart : true))
    .join('\n')
}

function typstString(value: string): string {
  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t')
  return `"${escaped}"`
}

function rawInline(value: string): string {
  const normalized = value.replace(/\r\n?/g, '\n')
  if (!normalized.includes('`') && !normalized.includes('\n')) {
    return `\`${normalized}\``
  }
  return `#raw(${typstString(normalized)})`
}

function rawBlock(node: Code): string {
  const value = node.value.replace(/\r\n?/g, '\n')
  const lang = (node.lang ?? '').trim()
  const runs = value.match(/`+/g) ?? []
  const longest = runs.reduce((max, run) => Math.max(max, run.length), 0)
  const fence = '`'.repeat(Math.max(3, longest + 1))
  const trailing = value.endsWith('\n') ? '' : '\n'
  return `${fence}${lang}\n${value}${trailing}${fence}`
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

function headingWithLabel(
  heading: Heading,
): { label?: string; children: Heading['children'] } {
  const children = heading.children
  if (children.length === 0) return { children }

  const last = children[children.length - 1]
  if (last.type !== 'text') return { children }

  const match = /\s*\{#([^{}\s]+)\}\s*$/.exec(last.value)
  if (!match) return { children }

  const remaining = last.value.slice(0, match.index)
  const nextChildren =
    remaining.length > 0
      ? [...children.slice(0, -1), { ...last, value: remaining }]
      : children.slice(0, -1)

  return { label: match[1], children: nextChildren }
}

function renderInline(
  nodes: PhrasingContent[],
  ctx: Context,
  initialLineStart = false,
): string {
  let out = ''
  for (const node of nodes) {
    const lineStart = out.length === 0 ? initialLineStart : out.endsWith('\n')
    out += renderInlineNode(node, ctx, lineStart)
  }
  return out
}

function renderInlineNode(
  node: PhrasingContent,
  ctx: Context,
  lineStart: boolean,
): string {
  switch (node.type) {
    case 'text':
      return escapeText((node as Text).value, lineStart)

    case 'emphasis':
      return `_${renderInline((node as Emphasis).children, ctx, false)}_`

    case 'strong':
      return `*${renderInline((node as Strong).children, ctx, false)}*`

    case 'delete':
      return `#strike[${renderInline((node as Delete).children, ctx, false)}]`

    case 'inlineCode':
      return rawInline((node as InlineCode).value)

    case 'break':
      return '\\\n'

    case 'link':
      return renderLink(
        (node as Link).url,
        (node as Link).children,
        node,
        ctx,
      )

    case 'linkReference': {
      const ref = node as LinkReference
      const def = ctx.definitions.get(ref.identifier)
      if (!def) return renderInline(ref.children, ctx, lineStart)
      return renderLink(def.url, ref.children, node, ctx)
    }

    case 'image':
      return renderImage((node as Image).url)

    case 'imageReference': {
      const ref = node as ImageReference
      const def = ctx.definitions.get(ref.identifier)
      if (!def) return escapeText(ref.alt ?? '', lineStart)
      return renderImage(def.url)
    }

    case 'html':
      report(
        ctx,
        'warning',
        'raw-html',
        'Raw HTML is not rendered; shown as plain text.',
        node,
      )
      return escapeText((node as { value: string }).value, lineStart)

    case 'footnoteReference':
      return renderFootnoteReference(node as FootnoteReference, ctx)

    case 'textDirective': {
      const directive = node as TextDirective
      // Times and ratios such as 10:30 or 1:2 parse as directives without content; print them as typed.
      if (directive.children.length === 0 && Object.keys(directive.attributes ?? {}).length === 0) {
        return escapeText(`:${directive.name}`, lineStart)
      }
      report(
        ctx,
        'warning',
        'unknown-directive',
        `Unknown directive ":${directive.name}"; content kept as text.`,
        node,
      )
      return renderInline(directive.children, ctx, lineStart)
    }

    default: {
      const fallback = node as unknown as {
        children?: PhrasingContent[]
        value?: unknown
      }
      if (Array.isArray(fallback.children)) {
        return renderInline(fallback.children, ctx, lineStart)
      }
      if (typeof fallback.value === 'string') {
        return escapeText(fallback.value, lineStart)
      }
      return ''
    }
  }
}

function renderLink(
  url: string,
  children: PhrasingContent[],
  node: { position?: { start?: { line?: number } } },
  ctx: Context,
): string {
  if (url.startsWith('#')) {
    const id = url.slice(1)
    if (!ctx.labels.has(id)) {
      report(
        ctx,
        'error',
        'broken-reference',
        `Reference "#${id}" does not match any heading label.`,
        node,
      )
      // Typst refuses unknown labels; a marker keeps the preview rendering
      // while the diagnostic blocks export.
      const text = renderInline(children, ctx, false)
      return text === '' ? escapeText(`⟨#${id}⟩`, false) : text
    }
    const text = renderInline(children, ctx, false)
    if (text === '') return `@${id}`
    return `#link(<${id}>)[${text}]`
  }

  const destination = typstString(url)
  const text = renderInline(children, ctx, false)
  if (text === '') {
    return `#link(${destination})[${escapeText(url, false)}]`
  }
  return `#link(${destination})[${text}]`
}

function renderImage(path: string): string {
  return `#image(${typstString(path)}, width: 100%)`
}

function renderFootnoteReference(node: FootnoteReference, ctx: Context): string {
  const definition = ctx.footnotes.get(node.identifier)
  if (!definition) {
    return escapeText(`[^${node.label ?? node.identifier}]`, false)
  }

  if (ctx.activeFootnotes.has(node.identifier)) {
    return ''
  }

  ctx.activeFootnotes.add(node.identifier)
  let content = ''
  if (
    definition.children.length === 1 &&
    definition.children[0].type === 'paragraph'
  ) {
    content = renderInline(definition.children[0].children, ctx, false)
  } else {
    const blocks = renderBlocks(definition.children as RootContent[], ctx)
    content = blocks ? `\n${blocks}\n` : ''
  }
  ctx.activeFootnotes.delete(node.identifier)

  return `#footnote[${content}]`
}

function renderHeading(node: Heading, ctx: Context): string {
  const { label, children } = headingWithLabel(node)
  const text = renderInline(children, ctx, true)
  let line = `${'='.repeat(node.depth)} ${text}`

  if (label) {
    if (!isValidLabel(label)) {
      report(
        ctx,
        'error',
        'invalid-label',
        `Invalid heading label "#${label}".`,
        node,
      )
    } else {
      if (ctx.seenLabels.has(label)) {
        report(
          ctx,
          'error',
          'duplicate-label',
          `Duplicate heading label "#${label}".`,
          node,
        )
      } else {
        ctx.seenLabels.add(label)
      }
      line += ` <${label}>`
    }
  }

  return line
}

function indentLines(text: string, prefix: string): string {
  return text
    .split('\n')
    .map(line => (line.length > 0 ? `${prefix}${line}` : line))
    .join('\n')
}

function renderListItem(item: ListItem, marker: string, ctx: Context): string {
  const indent = ' '.repeat(marker.length)
  const checkbox =
    item.checked === true ? '☑ ' : item.checked === false ? '☐ ' : ''
  const children = item.children

  if (children.length === 0) {
    return `${marker}${checkbox}`.trimEnd()
  }

  const [first, ...rest] = children
  let out: string

  if (first.type === 'paragraph') {
    out = `${marker}${checkbox}${renderInline(first.children, ctx, false)}`
  } else {
    out = `${marker}${checkbox}`.trimEnd()
    const rendered = renderBlock(first, ctx)
    if (rendered) out += `\n\n${indentLines(rendered, indent)}`
  }

  for (const child of rest) {
    const rendered = renderBlock(child, ctx)
    if (!rendered) continue
    if (child.type === 'list') {
      out += `\n${indentLines(rendered, indent)}`
    } else {
      out += `\n\n${indentLines(rendered, indent)}`
    }
  }

  return out
}

function renderList(node: List, ctx: Context): string {
  const ordered = node.ordered === true
  const start = node.start ?? 1
  return node.children
    .map((item, index) => {
      let marker: string
      if (!ordered) {
        marker = '- '
      } else if (start === 1) {
        marker = '+ '
      } else {
        marker = `${start + index}. `
      }
      const rendered = renderListItem(item, marker, ctx)
      return rendered ? `${lineMark(lineOf(item))}${rendered}` : rendered
    })
    .join('\n')
}

function renderTableRow(row: { children: TableCell[] }, ctx: Context): string {
  return row.children
    .map(cell => `[${renderInline(cell.children, ctx, false)}]`)
    .join(', ')
}

function renderTable(node: Table, ctx: Context): string {
  const rows = node.children
  const rawAlign = node.align ?? []
  const columns = rawAlign.length || rows[0]?.children.length || 0
  const align = Array.from({ length: columns }, (_, index) => {
    const value = rawAlign[index]
    return value === 'right' || value === 'center' || value === 'left'
      ? value
      : 'left'
  })

  const parts = [`columns: ${columns}`, `align: (${align.join(', ')})`]
  if (rows.length > 0) {
    parts.push(`table.header(${renderTableRow(rows[0], ctx)})`)
    for (let index = 1; index < rows.length; index++) {
      parts.push(renderTableRow(rows[index], ctx))
    }
  }

  return `#table(${parts.join(', ')})`
}

function renderBlockquote(node: Blockquote, ctx: Context): string {
  const content = renderBlocks(node.children as RootContent[], ctx)
  if (!content) return '#quote(block: true)[]'
  return `#quote(block: true)[\n${content}\n]`
}

/**
 * Directive attributes are not parsed as Markdown, so backslash escapes (such
 * as the ones placeholders add around `&` or `*`) are resolved here.
 */
function unescapeAttribute(value: string): string {
  return value.replace(/\\([!-/:-@[-`{-~])/g, '$1')
}

function renderSignature(node: LeafDirective): string {
  const attributes = node.attributes ?? {}
  const keys = ['party', 'name', 'role'] as const
  const fields = keys.map(key => {
    const value = attributes[key]
    const rendered =
      value === undefined || value === null ? 'none' : typstString(unescapeAttribute(value))
    return `${key}: ${rendered}`
  })
  return `(${fields.join(', ')})`
}

function renderSignatures(node: ContainerDirective, ctx: Context): string {
  const signers: string[] = []
  const extras: string[] = []

  for (const child of node.children) {
    if (child.type === 'leafDirective' && child.name === 'signature') {
      signers.push(renderSignature(child as LeafDirective))
      continue
    }

    if (
      child.type === 'containerDirective' ||
      child.type === 'leafDirective'
    ) {
      const directive = child as ContainerDirective | LeafDirective
      report(
        ctx,
        'warning',
        'unknown-directive',
        `Unknown directive "${directive.name}"; content kept as text.`,
        child,
      )
      if (directive.type === 'containerDirective') {
        const content = renderBlocks(
          directive.children as RootContent[],
          ctx,
        )
        if (content) extras.push(content)
      } else if (directive.children.length > 0) {
        const content = renderInline(directive.children, ctx, false)
        if (content) extras.push(content)
      }
      continue
    }

    const rendered = renderBlock(child as RootContent, ctx)
    if (rendered) extras.push(rendered)
  }

  let list: string
  if (signers.length === 0) {
    list = '()'
  } else if (signers.length === 1) {
    list = `(${signers[0]},)`
  } else {
    list = `(${signers.join(', ')})`
  }

  const block = `#wisch-signatures(${list})`
  return [block, ...extras].join('\n\n')
}

function renderContainerDirective(
  node: ContainerDirective,
  ctx: Context,
): string {
  switch (node.name) {
    case 'signatures':
      return renderSignatures(node, ctx)

    default:
      report(
        ctx,
        'warning',
        'unknown-directive',
        `Unknown directive ":::${node.name}"; content kept as text.`,
        node,
      )
      return renderBlocks(node.children as RootContent[], ctx)
  }
}

function renderLeafDirective(node: LeafDirective, ctx: Context): string {
  switch (node.name) {
    case 'pagebreak':
      return '#pagebreak()'

    case 'signature':
      report(
        ctx,
        'warning',
        'unknown-directive',
        'Directive "::signature" is only valid inside ":::signatures"; content kept as text.',
        node,
      )
      return renderInline(node.children, ctx, false)

    default:
      report(
        ctx,
        'warning',
        'unknown-directive',
        `Unknown directive "::${node.name}"; content kept as text.`,
        node,
      )
      return renderInline(node.children, ctx, false)
  }
}

function renderBlockContent(node: RootContent, ctx: Context): string {
  switch (node.type) {
    case 'paragraph': {
      const rendered = renderInline((node as Paragraph).children, ctx, true)
      return rendered ? markLines(rendered, lineOf(node)) : rendered
    }

    case 'heading':
      return renderHeading(node as Heading, ctx)

    case 'code': {
      const rendered = rawBlock(node as Code)
      return rendered ? markLines(rendered, lineOf(node)) : rendered
    }

    case 'blockquote':
      return renderBlockquote(node as Blockquote, ctx)

    case 'list':
      return renderList(node as List, ctx)

    case 'thematicBreak':
      return '#line(length: 100%)'

    case 'table':
      return renderTable(node as Table, ctx)

    case 'html':
      report(
        ctx,
        'warning',
        'raw-html',
        'Raw HTML is not rendered; shown as plain text.',
        node,
      )
      return escapeText((node as { value: string }).value, true)

    case 'footnoteDefinition':
      return ''

    case 'definition':
      return ''

    case 'containerDirective':
      return renderContainerDirective(node as ContainerDirective, ctx)

    case 'leafDirective':
      return renderLeafDirective(node as LeafDirective, ctx)

    default: {
      const fallback = node as unknown as {
        children?: RootContent[]
        value?: unknown
      }
      if (Array.isArray(fallback.children)) {
        return renderBlocks(fallback.children, ctx)
      }
      if (typeof fallback.value === 'string') {
        return escapeText(fallback.value, true)
      }
      return ''
    }
  }
}

function renderBlock(node: RootContent, ctx: Context): string {
  const rendered = renderBlockContent(node, ctx)
  return rendered ? `${lineMark(lineOf(node))}${rendered}` : rendered
}

function renderBlocks(nodes: RootContent[], ctx: Context): string {
  return nodes
    .map(node => renderBlock(node, ctx))
    .filter(part => part.length > 0)
    .join('\n\n')
}

export function markdownToTypst(markdownBody: string): MarkdownToTypstResult {
  const tree = parser.parse(markdownBody) as Root
  const labels = new Set<string>()
  const footnotes = new Map<string, FootnoteDefinition>()
  const definitions = new Map<string, Definition>()

  walk(tree, node => {
    if (node.type === 'heading') {
      const { label } = headingWithLabel(node as unknown as Heading)
      if (label) labels.add(label)
    } else if (node.type === 'footnoteDefinition') {
      const definition = node as unknown as FootnoteDefinition
      if (!footnotes.has(definition.identifier)) {
        footnotes.set(definition.identifier, definition)
      }
    } else if (node.type === 'definition') {
      const definition = node as unknown as Definition
      if (!definitions.has(definition.identifier)) {
        definitions.set(definition.identifier, definition)
      }
    }
  })

  const ctx: Context = {
    diagnostics: [],
    labels,
    seenLabels: new Set(),
    footnotes,
    definitions,
    activeFootnotes: new Set(),
  }

  const { typst, lineMap } = extractLineMap(renderBlocks(tree.children, ctx))
  return { typst, diagnostics: ctx.diagnostics, lineMap }
}
