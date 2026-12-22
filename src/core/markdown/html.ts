/**
 * Renders Markdown to an HTML fragment for rich clipboard text.
 *
 * Pure module: no DOM. Raw HTML is escaped and shown as plain text, matching
 * the document specification. Directives become readable HTML: page breaks
 * become rules and signature blocks become simple blocks.
 */
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkDirective from 'remark-directive'

interface AstNode {
  type: string
  children?: AstNode[]
  value?: string
  depth?: number
  ordered?: boolean | null
  start?: number | null
  checked?: boolean | null
  lang?: string | null
  url?: string
  title?: string | null
  alt?: string | null
  identifier?: string
  label?: string
  name?: string
  attributes?: Record<string, string | null | undefined> | null
  align?: Array<'left' | 'right' | 'center' | null> | null
}

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkDirective)

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function escapeAttribute(text: string): string {
  return escapeHtml(text).replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function safeUrl(url: string | undefined): string | undefined {
  if (!url) return undefined
  const trimmed = url.trim()
  if (/^(?:javascript|vbscript|data):/i.test(trimmed)) return undefined
  return trimmed
}

const CELL_STYLE = 'border:1px solid #c8c8c8;padding:4px 8px;vertical-align:top'

function renderInline(nodes: AstNode[] | undefined): string {
  if (!nodes) return ''
  return nodes.map(renderInlineNode).join('')
}

function renderInlineNode(node: AstNode): string {
  switch (node.type) {
    case 'text':
      return escapeHtml(node.value ?? '')
    case 'emphasis':
      return `<em>${renderInline(node.children)}</em>`
    case 'strong':
      return `<strong>${renderInline(node.children)}</strong>`
    case 'delete':
      return `<del>${renderInline(node.children)}</del>`
    case 'inlineCode':
      return `<code>${escapeHtml(node.value ?? '')}</code>`
    case 'break':
      return '<br>\n'
    case 'link': {
      const url = safeUrl(node.url)
      const title = node.title ? ` title="${escapeAttribute(node.title)}"` : ''
      const content = renderInline(node.children)
      return url ? `<a href="${escapeAttribute(url)}"${title}>${content}</a>` : content
    }
    case 'image': {
      const url = safeUrl(node.url)
      if (!url) return escapeHtml(node.alt ?? '')
      const title = node.title ? ` title="${escapeAttribute(node.title)}"` : ''
      return `<img src="${escapeAttribute(url)}" alt="${escapeAttribute(node.alt ?? '')}"${title}>`
    }
    case 'html':
      return escapeHtml(node.value ?? '')
    case 'footnoteReference': {
      const identifier = node.identifier ?? ''
      const label = node.label ?? identifier
      return `<sup><a href="#fn-${escapeAttribute(identifier)}">[${escapeHtml(label)}]</a></sup>`
    }
    case 'textDirective':
      if (node.children && node.children.length > 0) return renderInline(node.children)
      return `:${node.name ?? ''}`
    default:
      if (node.children) return renderInline(node.children)
      if (typeof node.value === 'string') return escapeHtml(node.value)
      return ''
  }
}

function renderBlocks(nodes: AstNode[] | undefined): string {
  if (!nodes) return ''
  return nodes.map(renderBlock).filter(Boolean).join('')
}

function renderBlock(node: AstNode): string {
  switch (node.type) {
    case 'root':
      return renderBlocks(node.children)
    case 'heading': {
      const depth = Math.min(Math.max(node.depth ?? 1, 1), 6)
      return `<h${depth}>${renderInline(node.children)}</h${depth}>\n`
    }
    case 'paragraph':
      return `<p>${renderInline(node.children)}</p>\n`
    case 'blockquote':
      return `<blockquote>${renderBlocks(node.children)}</blockquote>\n`
    case 'code': {
      const language = node.lang ? ` class="language-${escapeAttribute(node.lang)}"` : ''
      return `<pre><code${language}>${escapeHtml(node.value ?? '')}</code></pre>\n`
    }
    case 'thematicBreak':
      return '<hr>\n'
    case 'list': {
      const tag = node.ordered ? 'ol' : 'ul'
      const start = node.ordered && node.start && node.start !== 1 ? ` start="${node.start}"` : ''
      const items = (node.children ?? []).map(renderListItem).join('')
      return `<${tag}${start}>\n${items}</${tag}>\n`
    }
    case 'listItem':
      return renderListItem(node)
    case 'table':
      return renderTable(node)
    case 'html':
      return `<p>${escapeHtml(node.value ?? '')}</p>\n`
    case 'definition':
    case 'yaml':
      return ''
    case 'footnoteDefinition': {
      const id = escapeAttribute(node.identifier ?? '')
      return `<div id="fn-${id}">${renderBlocks(node.children)}</div>\n`
    }
    case 'containerDirective':
      if (node.name === 'signatures') {
        return `<div class="signatures">${renderBlocks(node.children)}</div>\n`
      }
      return renderBlocks(node.children)
    case 'leafDirective':
      if (node.name === 'pagebreak') return '<hr>\n'
      if (node.name === 'signature') {
        const attributes = node.attributes ?? {}
        const lines = ['name', 'role', 'party']
          .map(key => attributes[key])
          .filter((value): value is string => typeof value === 'string' && value.trim() !== '')
          .map(value => `<div>${escapeHtml(value)}</div>`)
          .join('')
        return `<div class="signature">${lines || '&nbsp;'}</div>\n`
      }
      return node.children && node.children.length > 0 ? renderInline(node.children) : ''
    default:
      if (node.children && node.children.length > 0) return renderBlocks(node.children)
      if (typeof node.value === 'string') return `<p>${escapeHtml(node.value)}</p>\n`
      return ''
  }
}

function renderListItem(node: AstNode): string {
  const checkbox = typeof node.checked === 'boolean'
    ? `<input type="checkbox" disabled${node.checked ? ' checked' : ''}> `
    : ''
  const content = renderBlocks(node.children)
  return `<li>${checkbox}${content}</li>\n`
}

function renderTable(node: AstNode): string {
  const rows = node.children ?? []
  if (rows.length === 0) return ''
  const align = node.align ?? []
  const renderRow = (row: AstNode, header: boolean) => {
    const cells = (row.children ?? []).map((cell, index) => {
      const tag = header ? 'th' : 'td'
      const alignment = align[index] ? `text-align:${align[index]};` : ''
      return `<${tag} style="${alignment}${CELL_STYLE}">${renderInline(cell.children)}</${tag}>`
    }).join('')
    return `<tr>${cells}</tr>\n`
  }
  const head = `<thead>\n${renderRow(rows[0], true)}</thead>\n`
  const body = rows.length > 1
    ? `<tbody>\n${rows.slice(1).map(row => renderRow(row, false)).join('')}</tbody>\n`
    : ''
  return `<table style="border-collapse:collapse">\n${head}${body}</table>\n`
}

/** Renders a Markdown body (frontmatter already removed) to an HTML fragment. */
export function markdownToHtml(markdownBody: string): string {
  const tree = parser.parse(markdownBody) as unknown as AstNode
  return renderBlocks(tree.children).trimEnd()
}
