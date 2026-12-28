import { beforeAll, describe, expect, it } from 'vitest'
import { currentCore, markdownToTypst } from '../core-wasm'
import type { PageTextItem, PageTextLayout } from '../render/preview'
import {
  alignMarkdownLines,
  buildJumpIndex,
  findRangeAtOffset,
  findRangeForSourceLine,
  flattenPdfText,
  hitTestTextItem,
  markdownLineText,
  matchSourceLines,
  sourceLineAtPoint,
  sourceTextLines,
  textOffsetAtPoint,
  type JumpSource,
} from './preview-jump'

async function jumpSource(source: string): Promise<JumpSource> {
  const parsed = await currentCore().parseDocument(source, 'doc.md')
  const converted = await markdownToTypst(parsed.body)
  return {
    markdown: parsed.body,
    body: parsed.body,
    bodyStartLine: parsed.bodyStartLine,
    lineMap: converted.lineMap,
  }
}

function pdfPage(lines: Array<string | undefined>, { width = 600, height = 800, top = 80, step = 32 } = {}): PageTextLayout {
  const items: PageTextItem[] = []
  let y = top
  for (const line of lines) {
    if (line) items.push({ str: line, x: 60, y, width: line.length * 8, height: 14 })
    y += step
  }
  return { width, height, items }
}

function centerOf(layout: PageTextLayout, text: string): { x: number; y: number } {
  const item = layout.items.find(entry => entry.str === text)
  if (!item) throw new Error(`No item "${text}"`)
  return { x: item.x + item.width / 2, y: item.y + item.height / 2 }
}

describe('flattenPdfText', () => {
  it('joins runs in reading order with spaces at real gaps and line breaks only', () => {
    const page: PageTextLayout = {
      width: 600,
      height: 800,
      items: [
        { str: 'Hello', x: 0, y: 0, width: 40, height: 10 },
        { str: 'world', x: 50, y: 0, width: 40, height: 10 },
        { str: '!', x: 91, y: 0, width: 5, height: 10 },
        { str: 'Next', x: 0, y: 20, width: 30, height: 10 },
        { str: '   ', x: 35, y: 20, width: 5, height: 10 },
      ],
    }
    const second: PageTextLayout = {
      width: 600,
      height: 800,
      items: [{ str: 'Page two', x: 0, y: 0, width: 60, height: 10 }],
    }
    const flat = flattenPdfText([page, second])
    expect(flat.text).toBe('Hello world! Next Page two')
    expect(flat.pages[0]).toEqual([
      { start: 0, end: 5 },
      { start: 6, end: 11 },
      { start: 11, end: 12 },
      { start: 13, end: 17 },
      { start: 17, end: 17 },
    ])
    expect(flat.pages[1]).toEqual([{ start: 18, end: 26 }])
  })
})

describe('hitTestTextItem', () => {
  const layout = pdfPage(['First line', 'Second line'])

  it('finds the run under the point', () => {
    const { x, y } = centerOf(layout, 'Second line')
    expect(hitTestTextItem(layout, x, y)).toBe(1)
  })

  it('falls back to the nearest run when the click lands in empty space', () => {
    const second = layout.items[1]
    expect(hitTestTextItem(layout, second.x + 20, second.y + second.height + 80)).toBe(1)
    expect(hitTestTextItem(layout, 0, 0)).toBe(0)
  })

  it('returns -1 for a page without text', () => {
    expect(hitTestTextItem({ width: 600, height: 800, items: [] }, 10, 10)).toBe(-1)
  })
})

describe('markdownLineText', () => {
  it.each([
    ['## Price', 'Price'],
    ['**Total** and _both_ with `code`', 'Total and both with code'],
    ['- [x] Done *now*', 'Done now'],
    ['3. Third item', 'Third item'],
    ['| Item | Amount |', 'Item Amount'],
    ['|---|--:|', ''],
    ['See [Orchard & Co.](https://example.com).', 'See Orchard & Co..'],
    ['Orchard \\& Co.', 'Orchard & Co.'],
    [':::signatures', ''],
    ['::pagebreak', ''],
    ['> Quoted **text**', 'Quoted text'],
    ['snake_case stays', 'snake_case stays'],
    ['A &amp; B', 'A & B'],
    ['', ''],
  ])('turns %j into %j', (line, expected) => {
    expect(markdownLineText(line)).toBe(expected)
  })

  it('drops images and footnote markers but keeps link text', () => {
    expect(markdownLineText('![Plan](plan.png) after')).toBe('after')
    expect(markdownLineText('Text[^1] and [ref][site].')).toBe('Text and ref.')
  })
})

describe('alignMarkdownLines', () => {
  it('maps one-to-one when the filled body keeps the line count', () => {
    expect(alignMarkdownLines('Dear {{ name }},\n\nBye', 'Dear Alex,\n\nBye', 5)).toEqual([5, 6, 7])
  })

  it('skips standalone Liquid control tags around a conditional block', () => {
    const body = '{% if show %}\nVisible line\n{% endif %}\nAlways'
    expect(alignMarkdownLines(body, 'Visible line\nAlways', 10)).toEqual([11, 13])
  })

  it('matches inline placeholders inside conditional blocks', () => {
    const body = '{% if x %}\nDear {{ name }},\n{% endif %}\nBye'
    expect(alignMarkdownLines(body, 'Dear Alex,\nBye', 8)).toEqual([9, 11])
  })

  it('maps repeated loop output back to the loop body line', () => {
    const body = '{% for item in items %}\n- {{ item }}\n{% endfor %}\nAfter'
    expect(alignMarkdownLines(body, '- A\n- B\nAfter', 1)).toEqual([2, 2, 4])
  })

  it('handles a loop that prints nothing', () => {
    const body = '{% for item in items %}\n- {{ item }}\n{% endfor %}\nAfter'
    expect(alignMarkdownLines(body, 'After', 1)).toEqual([4])
  })
})

describe('jump index', () => {
  const source = [
    '---',
    'title: Report',
    '---',
    '# Report',
    '',
    'Intro paragraph with **bold** text.',
    '',
    '## Second section',
    '',
    'Some text in the second section.',
    '',
    '| Item | Amount |',
    '|------|-------:|',
    '| Design | 4000 |',
    '',
    '- First item',
    '- Second item',
    '',
  ].join('\n')

  let converted: JumpSource
  beforeAll(async () => { converted = await jumpSource(source) })
  const page1 = pdfPage(['Layout header', 'Report', 'Intro paragraph with bold text.', 'Second section', 'Some text in the second section.'])
  const page2 = pdfPage(['Item Amount', 'Design 4000', 'First item', 'Second item'])

  it('lists the rendered body lines with their full source lines', () => {
    const lines = sourceTextLines(converted)
    expect(lines.map(line => [line.line, line.text])).toEqual([
      [4, 'Report'],
      [6, 'Intro paragraph with bold text.'],
      [8, 'Second section'],
      [10, 'Some text in the second section.'],
      // A table converts to one Typst line, mapped to the table's first line.
      [12, 'Item Amount'],
      [16, 'First item'],
      [17, 'Second item'],
    ])
  })

  it('matches lines sequentially in the flattened PDF text and skips layout text', () => {
    const flat = flattenPdfText([page1, page2])
    const matches = matchSourceLines(flat.text, sourceTextLines(converted))
    expect(matches.map(match => match.line)).toEqual([4, 6, 8, 10, 12, 16, 17])
    for (const match of matches) {
      expect(match.start).toBeLessThan(match.end)
    }
  })

  it('maps a click on page 2 text to its source line', () => {
    const index = buildJumpIndex(converted, [page1, page2])
    // A table row maps to the table's start line (the only Typst line it has).
    const design = centerOf(page2, 'Design 4000')
    expect(sourceLineAtPoint(index, page2, 1, design.x, design.y)).toBe(12)
    const second = centerOf(page2, 'Second item')
    expect(sourceLineAtPoint(index, page2, 1, second.x, second.y)).toBe(17)
    const report = centerOf(page1, 'Report')
    expect(sourceLineAtPoint(index, page1, 0, report.x, report.y)).toBe(4)
    // Clicking on the layout header falls back to the nearest mapped line (the body start).
    const header = centerOf(page1, 'Layout header')
    expect(sourceLineAtPoint(index, page1, 0, header.x, header.y)).toBe(4)
  })

  it('locates the page and vertical position for a source line', () => {
    const index = buildJumpIndex(converted, [page1, page2])
    const early = findRangeForSourceLine(index.ranges, 8)
    expect(early).toMatchObject({ line: 8, page: 0 })
    const late = findRangeForSourceLine(index.ranges, 16)
    expect(late).toMatchObject({ line: 16, page: 1 })
    expect(late!.y).toBeGreaterThan(0)
    // Empty source lines resolve to the nearest mapped line.
    expect(findRangeForSourceLine(index.ranges, 9)?.line).toBe(8)
    expect(findRangeForSourceLine(index.ranges, 99)?.line).toBe(17)
  })

  it('finds the range containing an offset or the nearest one', () => {
    const index = buildJumpIndex(converted, [page1, page2])
    const late = index.ranges.find(range => range.line === 16)!
    expect(findRangeAtOffset(index.ranges, late.start + 2)?.line).toBe(16)
    expect(findRangeAtOffset(index.ranges, late.end)?.line).toBe(16)
    expect(findRangeAtOffset(index.ranges, late.end + 1)?.line).toBe(17)
    expect(findRangeAtOffset(index.ranges, 0)?.line).toBe(4)
  })

  it('maps a point inside a text run horizontally to an offset inside that run', () => {
    const flat = flattenPdfText([page1, page2])
    const design = page2.items.find(item => item.str === 'Design 4000')!
    const itemIndex = page2.items.indexOf(design)
    expect(textOffsetAtPoint(page2, flat.pages[1], design.x + 2, design.y + 2))
      .toBeGreaterThanOrEqual(flat.pages[1][itemIndex].start)
  })
})
