/**
 * Escape a value inserted by a Liquid output tag so the subsequent Markdown
 * parse treats it as plain text instead of formatting.
 *
 * Characters that are always meaningful inline are escaped with a backslash.
 * Characters that only start block syntax (list markers, headings, directives,
 * setext underlines) are escaped at the start of a line, so ordinary values
 * such as `1.234,56` or `2026-12-21` stay readable in the filled Markdown.
 */
const ALWAYS_ESCAPED = new Set([
  '\\',
  '`',
  '*',
  '_',
  '[',
  ']',
  '{',
  '}',
  '(',
  ')',
  '#',
  '!',
  '|',
  '<',
  '>',
  '~',
  '&',
  '@',
])

function escapeLine(line: string, lineStart: boolean): string {
  if (!lineStart) {
    return escapeAlways(line)
  }

  const indentMatch = /^[ \t]*/.exec(line)
  const indent = indentMatch ? indentMatch[0] : ''
  const rest = line.slice(indent.length)
  if (rest.length === 0) return line

  const extra = new Set<number>()

  // Block directive, e.g. `::pagebreak`.
  if (rest.startsWith(':')) extra.add(0)

  // Setext heading underline, e.g. `===`.
  if (/^=+(?:[ \t]*)$/.test(rest)) extra.add(0)

  // Bullet list marker or thematic break, e.g. `- item` or `---`.
  if (/^[-+](?:[ \t]|$)/.test(rest) || /^-+[ \t]*$/.test(rest)) {
    extra.add(0)
  }

  // Ordered list marker, e.g. `1. item` or `1) item`.
  const ordered = /^(\d{1,9})([.)])(?=[ \t]|$)/.exec(rest)
  if (ordered) extra.add(ordered[1].length)

  // Four spaces or a tab at line start would become an indented code block.
  const safeIndent =
    indent.length >= 4 || indent.includes('\t')
      ? Array.from(indent, (ch) => (ch === '\t' ? '&#9;' : '&#32;')).join('')
      : indent

  let out = safeIndent
  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i]
    if (ALWAYS_ESCAPED.has(ch) || extra.has(i)) {
      out += `\\${ch}`
    } else {
      out += ch
    }
  }
  return out
}

function escapeAlways(text: string): string {
  let out = ''
  for (const ch of text) {
    if (ALWAYS_ESCAPED.has(ch)) out += `\\${ch}`
    else out += ch
  }
  return out
}

export function escapeMarkdown(
  value: string,
  firstLineStartsAtLineStart = true,
): string {
  const lines = value.replace(/\r\n?/g, '\n').split('\n')
  return lines
    .map((line, index) =>
      escapeLine(
        line,
        index === 0 ? firstLineStartsAtLineStart : true,
      ),
    )
    .join('\n')
}
