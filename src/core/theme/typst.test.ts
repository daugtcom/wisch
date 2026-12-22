import { describe, expect, it } from 'vitest'
import { DEFAULT_THEME, type Theme } from './schema'
import { themeToTypst, typstString } from './typst'

const fullTheme: Theme = {
  name: 'Daugt',
  logo: 'logo.svg',
  colors: { text: '#1f2937', accent: '#165949', muted: '#6b7280' },
  fonts: { body: 'fonts/Body.ttf', heading: 'Atkinson Hyperlegible' },
  sizes: { body: 12, small: 9, h1: 28, h2: 18, h3: 14 },
  spacing: { paragraph: 4, margin: { top: 20, right: 18, bottom: 24, left: 16 } },
}

describe('themeToTypst', () => {
  it('renders a full theme as a Typst preamble', () => {
    expect(themeToTypst(fullTheme)).toMatchInlineSnapshot(`
      "#set page(margin: (top: 20mm, right: 18mm, bottom: 24mm, left: 16mm))
      #set text(font: "fonts/Body.ttf", size: 12pt, fill: rgb("#1f2937"))
      #set par(spacing: 4mm)
      #show heading: set text(font: "Atkinson Hyperlegible")
      #show heading.where(level: 1): set text(size: 28pt)
      #show heading.where(level: 2): set text(size: 18pt)
      #show heading.where(level: 3): set text(size: 14pt)
      #let wisch-theme = (accent: rgb("#165949"), muted: rgb("#6b7280"), logo: "logo.svg")
      "
    `)
  })

  it('renders a theme without a logo as none', () => {
    expect(themeToTypst(DEFAULT_THEME)).toMatchInlineSnapshot(`
      "#set page(margin: (top: 22mm, right: 22mm, bottom: 22mm, left: 22mm))
      #set text(font: "Atkinson Hyperlegible", size: 11pt, fill: rgb("#1a1a1a"))
      #set par(spacing: 3mm)
      #show heading: set text(font: "Atkinson Hyperlegible")
      #show heading.where(level: 1): set text(size: 24pt)
      #show heading.where(level: 2): set text(size: 16pt)
      #show heading.where(level: 3): set text(size: 13pt)
      #let wisch-theme = (accent: rgb("#165949"), muted: rgb("#6b7280"), logo: none)
      "
    `)
  })

  it('escapes strings in every generated value', () => {
    const evil: Theme = {
      ...fullTheme,
      logo: 'logo".svg\n#panic(1)',
      colors: { text: '#111111', accent: '#222222', muted: '#333333' },
      fonts: { body: 'Body"\\Regular.ttf', heading: 'Head\n#panic' },
    }
    const preamble = themeToTypst(evil)
    expect(preamble).toContain('font: "Body\\"\\\\Regular.ttf"')
    expect(preamble).toContain('font: "Head\\n#panic"')
    expect(preamble).toContain('logo: "logo\\".svg\\n#panic(1)"')
    // The injected newlines are escaped, so values never start a new Typst line.
    expect(preamble.trimEnd().split('\n')).toHaveLength(8)
    expect(preamble).toMatchInlineSnapshot(`
      "#set page(margin: (top: 20mm, right: 18mm, bottom: 24mm, left: 16mm))
      #set text(font: "Body\\"\\\\Regular.ttf", size: 12pt, fill: rgb("#111111"))
      #set par(spacing: 4mm)
      #show heading: set text(font: "Head\\n#panic")
      #show heading.where(level: 1): set text(size: 28pt)
      #show heading.where(level: 2): set text(size: 18pt)
      #show heading.where(level: 3): set text(size: 14pt)
      #let wisch-theme = (accent: rgb("#222222"), muted: rgb("#333333"), logo: "logo\\".svg\\n#panic(1)")
      "
    `)
  })

  it('escapes Typst string literals', () => {
    expect(typstString('plain')).toBe('"plain"')
    expect(typstString('a"b\\c\nd\re\tf')).toBe('"a\\"b\\\\c\\nd\\re\\tf"')
    expect(typstString('\u0000\u001f\u007f')).toBe('"\\u{0}\\u{1f}\\u{7f}"')
    expect(typstString('Grüße')).toBe('"Grüße"')
  })
})
