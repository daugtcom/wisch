import type { Theme } from './schema'
import { DEFAULT_PAPER_FORMAT, typstPaper, type PaperFormat } from '../paper'

/** Escapes a value as a Typst string literal, including quotes, backslashes and control characters. */
export function typstString(value: string): string {
  let escaped = ''
  for (const char of value) {
    const code = char.codePointAt(0)!
    switch (char) {
      case '\\':
        escaped += '\\\\'
        break
      case '"':
        escaped += '\\"'
        break
      case '\n':
        escaped += '\\n'
        break
      case '\r':
        escaped += '\\r'
        break
      case '\t':
        escaped += '\\t'
        break
      default:
        escaped += code < 0x20 || code === 0x7f ? `\\u{${code.toString(16)}}` : char
    }
  }
  return `"${escaped}"`
}

function number(value: number): string {
  return value === 0 ? '0' : String(value)
}

/** Converts a theme into a Typst preamble that sets page, text, heading and paragraph styles. */
export function themeToTypst(theme: Theme, paper: PaperFormat = DEFAULT_PAPER_FORMAT): string {
  const { colors, fonts, sizes, spacing } = theme
  const margin = spacing.margin
  const logo = theme.logo === undefined ? 'none' : typstString(theme.logo)
  return [
    `#set page(paper: ${typstString(typstPaper(paper))}, margin: (top: ${number(margin.top)}mm, right: ${number(margin.right)}mm, bottom: ${number(margin.bottom)}mm, left: ${number(margin.left)}mm))`,
    `#set text(font: ${typstString(fonts.body)}, size: ${number(sizes.body)}pt, fill: rgb(${typstString(colors.text)}))`,
    `#set par(spacing: ${number(spacing.paragraph)}mm)`,
    `#show heading: set text(font: ${typstString(fonts.heading)})`,
    `#show heading.where(level: 1): set text(size: ${number(sizes.h1)}pt)`,
    `#show heading.where(level: 2): set text(size: ${number(sizes.h2)}pt)`,
    `#show heading.where(level: 3): set text(size: ${number(sizes.h3)}pt)`,
    `#let wisch-theme = (accent: rgb(${typstString(colors.accent)}), muted: rgb(${typstString(colors.muted)}), logo: ${logo})`,
    '',
  ].join('\n')
}
