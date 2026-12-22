import { describe, expect, it } from 'vitest'
import { markdownToTypst, type LineMap } from './index'

/** `lineMap` as `[typstLine, markdownLine]` pairs (recorded in output order), for readable assertions. */
function pairs(lineMap: LineMap): Array<[number, number]> {
  return [...lineMap.entries()]
}

/** Asserts the line map is consistent: every mapped line exists in the output and input. */
function expectConsistent(markdown: string, result: ReturnType<typeof markdownToTypst>) {
  const typstLines = result.typst.split('\n').length
  const markdownLines = markdown.split('\n').length
  expect(result.typst).not.toContain('\u0000')
  expect(result.typst).not.toContain('\u0001')
  for (const [typstLine, mdLine] of result.lineMap) {
    expect(typstLine).toBeGreaterThanOrEqual(1)
    expect(typstLine).toBeLessThanOrEqual(typstLines)
    expect(mdLine).toBeGreaterThanOrEqual(1)
    expect(mdLine).toBeLessThanOrEqual(markdownLines)
  }
}

describe('markdownToTypst lineMap', () => {
  it('maps headings to their source lines', () => {
    const markdown = '# One\n\n## Two\n\n### Three'
    const result = markdownToTypst(markdown)
    expectConsistent(markdown, result)
    expect(result.typst).toBe('= One\n\n== Two\n\n=== Three')
    expect(pairs(result.lineMap)).toEqual([
      [1, 1],
      [3, 3],
      [5, 5],
    ])
  })

  it('maps each line of a multi-line paragraph and skips blank lines', () => {
    const markdown = 'First paragraph.\nStill first paragraph.\n\nSecond paragraph.'
    const result = markdownToTypst(markdown)
    expectConsistent(markdown, result)
    expect(pairs(result.lineMap)).toEqual([
      [1, 1],
      [2, 2],
      [4, 4],
    ])
  })

  it('maps a table to the line where it starts', () => {
    const markdown = 'Intro\n\n| Item | Amount |\n|---|--:|\n| Design | 4,000 |\n| Build | 6,400 |\n\nAfter'
    const result = markdownToTypst(markdown)
    expectConsistent(markdown, result)
    const typstLines = result.typst.split('\n')
    expect(typstLines[0]).toBe('Intro')
    expect(typstLines[2]).toMatch(/^#table\(/)
    expect(typstLines[4]).toBe('After')
    expect(pairs(result.lineMap)).toEqual([
      [1, 1],
      [3, 3],
      [5, 8],
    ])
  })

  it('maps list items, including nested items, to their own lines', () => {
    const markdown = '- One\n- Two\n  - Inner\n  - Deeper\n\n3. Third\n4. Fourth'
    const result = markdownToTypst(markdown)
    expectConsistent(markdown, result)
    const typstLines = result.typst.split('\n')
    expect(typstLines[0]).toBe('- One')
    expect(typstLines[1]).toBe('- Two')
    expect(typstLines[2]).toBe('  - Inner')
    expect(typstLines[3]).toBe('  - Deeper')
    expect(typstLines[5]).toBe('3. Third')
    expect(pairs(result.lineMap)).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
      [4, 4],
      [6, 6],
      [7, 7],
    ])
  })

  it('maps directives to the directive line', () => {
    const markdown = [
      '# Title',
      '',
      ':::signatures',
      '::signature{party="Studio Novak" name="Sam Novak"}',
      ':::',
      '',
      '::pagebreak',
      '',
      'End',
    ].join('\n')
    const result = markdownToTypst(markdown)
    expectConsistent(markdown, result)
    expect(pairs(result.lineMap)).toEqual([
      [1, 1],
      [3, 3],
      [5, 7],
      [7, 9],
    ])
  })

  it('maps code block lines to the fence and code lines', () => {
    const markdown = 'Before\n\n```ts\nconst a = 1\nconst b = 2\n```\n\nAfter'
    const result = markdownToTypst(markdown)
    expectConsistent(markdown, result)
    expect(pairs(result.lineMap)).toEqual([
      [1, 1],
      [3, 3],
      [4, 4],
      [5, 5],
      [6, 6],
      [8, 8],
    ])
  })

  it('maps blockquote content to the lines inside the quote', () => {
    const markdown = '> Quoted\n>\n> Second\n\nAfter'
    const result = markdownToTypst(markdown)
    expectConsistent(markdown, result)
    expect(pairs(result.lineMap)).toEqual([
      [1, 1],
      [2, 1],
      [4, 3],
      [5, 3],
      [7, 5],
    ])
  })

  it('keeps mapping after definitions that produce no output', () => {
    const markdown = 'See [ref][site].\n\n[site]: https://example.com\n\nAfter'
    const result = markdownToTypst(markdown)
    expectConsistent(markdown, result)
    expect(pairs(result.lineMap)).toEqual([
      [1, 1],
      [3, 5],
    ])
  })

  it('maps an empty document to an empty map', () => {
    const result = markdownToTypst('')
    expect(result.typst).toBe('')
    expect(pairs(result.lineMap)).toEqual([])
  })
})
