import { describe, it, expect } from 'vitest'
import { markdownToTypst } from './index'

describe('Markdown elements', () => {
  it('headings levels 1 to 6', () => {
    const result = markdownToTypst(
      '# One\n\n## Two\n\n### Three\n\n#### Four\n\n##### Five\n\n###### Six',
    )
    expect(result.diagnostics).toEqual([])
    expect(result.typst).toMatchSnapshot()
  })

  it('paragraphs', () => {
    const result = markdownToTypst(
      'First paragraph.\nStill first paragraph.\n\nSecond paragraph.',
    )
    expect(result.diagnostics).toEqual([])
    expect(result.typst).toMatchSnapshot()
  })

  it('emphasis', () => {
    const result = markdownToTypst(
      'This is *emphasized* and _also emphasized_.',
    )
    expect(result.diagnostics).toEqual([])
    expect(result.typst).toMatchSnapshot()
  })

  it('strong', () => {
    const result = markdownToTypst(
      'This is **strong** and __also strong__.',
    )
    expect(result.diagnostics).toEqual([])
    expect(result.typst).toMatchSnapshot()
  })

  it('strikethrough', () => {
    const result = markdownToTypst('This is ~~gone~~.')
    expect(result.diagnostics).toEqual([])
    expect(result.typst).toMatchSnapshot()
  })

  it('inline code', () => {
    const result = markdownToTypst(
      'Use `const x = 1` and ``a `tick` b``.',
    )
    expect(result.diagnostics).toEqual([])
    expect(result.typst).toMatchSnapshot()
  })

  it('code blocks keep raw content and language', () => {
    const result = markdownToTypst(
      '```ts\nconst sum = a + b\nif (a < b) "#not a heading"\n```\n\n```\nplain <block>\n```',
    )
    expect(result.diagnostics).toEqual([])
    expect(result.typst).toMatchSnapshot()
  })

  it('blockquotes', () => {
    const result = markdownToTypst(
      '> Quoted text.\n>\n> Second paragraph.\n>\n> - quoted item',
    )
    expect(result.diagnostics).toEqual([])
    expect(result.typst).toMatchSnapshot()
  })

  it('unordered lists', () => {
    const result = markdownToTypst('- One\n- Two\n- Three')
    expect(result.diagnostics).toEqual([])
    expect(result.typst).toMatchSnapshot()
  })

  it('ordered lists', () => {
    const result = markdownToTypst('1. First\n2. Second\n3. Third')
    expect(result.diagnostics).toEqual([])
    expect(result.typst).toMatchSnapshot()
  })

  it('ordered lists with a custom start', () => {
    const result = markdownToTypst('3. Third\n4. Fourth')
    expect(result.diagnostics).toEqual([])
    expect(result.typst).toMatchSnapshot()
  })

  it('nested lists', () => {
    const result = markdownToTypst(
      '- Outer\n  - Inner\n    - Deep\n- Outer two\n  1. Ordered child\n  2. Second child',
    )
    expect(result.diagnostics).toEqual([])
    expect(result.typst).toMatchSnapshot()
  })

  it('list items with multiple blocks', () => {
    const result = markdownToTypst(
      '- First paragraph.\n\n  Second paragraph.\n\n  - Nested\n\n- Next item',
    )
    expect(result.diagnostics).toEqual([])
    expect(result.typst).toMatchSnapshot()
  })

  it('task list items', () => {
    const result = markdownToTypst(
      '- [ ] Todo\n- [x] Done\n- Regular\n  - [X] Nested done',
    )
    expect(result.diagnostics).toEqual([])
    expect(result.typst).toMatchSnapshot()
  })

  it('thematic breaks', () => {
    const result = markdownToTypst('Before\n\n---\n\nAfter')
    expect(result.diagnostics).toEqual([])
    expect(result.typst).toMatchSnapshot()
  })

  it('links', () => {
    const result = markdownToTypst(
      '[Example](https://example.com/path?q=1) and [Titled](https://example.com "A title").',
    )
    expect(result.diagnostics).toEqual([])
    expect(result.typst).toMatchSnapshot()
  })

  it('autolinks', () => {
    const result = markdownToTypst(
      '<https://auto.example> and https://bare.example and www.example.com and <user@example.com> and user@example.com',
    )
    expect(result.diagnostics).toEqual([])
    expect(result.typst).toMatchSnapshot()
  })

  it('reference-style links', () => {
    const result = markdownToTypst(
      'See [Example][ref].\n\n[ref]: https://example.com "Title"',
    )
    expect(result.diagnostics).toEqual([])
    expect(result.typst).toMatchSnapshot()
  })

  it('images keep the path as written and use max width', () => {
    const result = markdownToTypst(
      '![Site plan](<images/site plan.png>)\n\n![Logo](../shared/logo.svg)',
    )
    expect(result.diagnostics).toEqual([])
    expect(result.typst).toMatchSnapshot()
  })

  it('reference-style images', () => {
    const result = markdownToTypst(
      '![Logo][img]\n\n[img]: assets/logo.svg',
    )
    expect(result.diagnostics).toEqual([])
    expect(result.typst).toMatchSnapshot()
  })

  it('GFM tables with header row and alignment', () => {
    const result = markdownToTypst(
      '| Name | Amount | Note |\n| :--- | ---: | :---: |\n| Widget | 100 | *new* |\n| Gadget | 250 | |',
    )
    expect(result.diagnostics).toEqual([])
    expect(result.typst).toMatchSnapshot()
  })

  it('footnotes', () => {
    const result = markdownToTypst(
      'A claim[^note] and another[^long].\n\n[^note]: A short note.\n[^long]: First paragraph.\n\n    Second paragraph.',
    )
    expect(result.diagnostics).toEqual([])
    expect(result.typst).toMatchSnapshot()
  })

  it('hard line breaks', () => {
    const result = markdownToTypst('First line  \nSecond line\\\nThird line')
    expect(result.diagnostics).toEqual([])
    expect(result.typst).toMatchSnapshot()
  })
})
