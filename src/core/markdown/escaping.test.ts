import { describe, it, expect } from 'vitest'
import { markdownToTypst } from './index'

function typst(source: string): string {
  const result = markdownToTypst(source)
  expect(result.diagnostics).toEqual([])
  return result.typst
}

describe('Typst escaping', () => {
  it.each([
    ['\\#', '\\#'],
    ['\\$', '\\$'],
    ['\\*', '\\*'],
    ['\\_', '\\_'],
    ['\\`', '\\`'],
    ['\\<', '\\<'],
    ['\\>', '\\>'],
    ['\\@', '\\@'],
    ['\\[', '\\['],
    ['\\]', '\\]'],
    ['\\~', '\\~'],
    ['\\\\', '\\\\'],
  ])('always escapes %s', (source, expected) => {
    expect(typst(source)).toBe(expected)
  })

  it('keeps literal asterisks from escaped Markdown', () => {
    expect(typst('\\*Star\\* GmbH')).toBe('\\*Star\\* GmbH')
  })

  it('escapes dollar signs', () => {
    expect(typst('$100')).toBe('\\$100')
  })

  it('escapes hashes', () => {
    expect(typst('#hashtag')).toBe('\\#hashtag')
  })

  it('escapes at signs in email autolink text', () => {
    expect(typst('user@example.com')).toBe(
      '#link("mailto:user@example.com")[user\\@example.com]',
    )
  })

  it('escapes at signs in plain text', () => {
    expect(typst('@mention')).toBe('\\@mention')
  })

  it('escapes angle brackets in escaped text', () => {
    expect(typst('\\<tag\\>')).toBe('\\<tag\\>')
  })

  it.each([
    ['= heading', '\\= heading'],
    ['\\- item', '\\- item'],
    ['\\+ item', '\\+ item'],
    ['/ term', '\\/ term'],
    ['1\\. item', '1\\. item'],
  ])('escapes line-start marker in %s', (source, expected) => {
    expect(typst(source)).toBe(expected)
  })

  it('escapes line-start markers after soft line breaks', () => {
    expect(typst('line\n= next\n2. next')).toBe(
      'line\n\\= next\n2\\. next',
    )
  })

  it('does not escape line-start markers in the middle of a line', () => {
    expect(typst('a = b - c + d \\/ e 2. f')).toBe(
      'a = b - c + d \\/ e 2. f',
    )
  })

  it('does not escape digits not followed by a dot at line start', () => {
    expect(typst('2026 is a year')).toBe('2026 is a year')
    expect(typst('1\\) item')).toBe('1) item')
  })
})

describe('typst shortcuts and comments', () => {
  it('escapes slashes so // and /* never start comments', () => {
    expect(markdownToTypst('a // b').typst).toContain('a \\/\\/ b')
  })

  it('keeps -- --- and ... literal', () => {
    const { typst } = markdownToTypst('one -- two --- three ... four')
    expect(typst).toContain('-\\-')
    expect(typst).toContain('.\\..')
  })
})

