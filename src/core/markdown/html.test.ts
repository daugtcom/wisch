import { describe, it, expect } from 'vitest'
import { markdownToTypst } from './index'

describe('raw HTML', () => {
  it('renders block HTML as escaped text with a warning', () => {
    const result = markdownToTypst('<div>hello</div>')
    expect(result.typst).toBe('\\<div\\>hello\\<\\/div\\>')
    expect(result.diagnostics).toEqual([
      {
        severity: 'warning',
        code: 'raw-html',
        message: 'Raw HTML is not rendered; shown as plain text.',
        line: 1,
      },
    ])
  })

  it('renders inline HTML as escaped text with a warning per node', () => {
    const result = markdownToTypst('Before <span>middle</span> after.')
    expect(result.typst).toBe(
      'Before \\<span\\>middle\\<\\/span\\> after.',
    )
    expect(result.diagnostics).toHaveLength(2)
    expect(result.diagnostics).toMatchObject([
      { severity: 'warning', code: 'raw-html', line: 1 },
      { severity: 'warning', code: 'raw-html', line: 1 },
    ])
  })

  it('treats a bare tag as escaped HTML', () => {
    const result = markdownToTypst('<tag>')
    expect(result.typst).toBe('\\<tag\\>')
    expect(result.diagnostics).toMatchObject([
      { severity: 'warning', code: 'raw-html', line: 1 },
    ])
  })

  it('reports the source line for each raw HTML node', () => {
    const result = markdownToTypst(
      'Intro\n\n<div>block</div>\n\nText with <em>inline</em> here.',
    )
    expect(result.typst).toBe(
      'Intro\n\n\\<div\\>block\\<\\/div\\>\n\nText with \\<em\\>inline\\<\\/em\\> here.',
    )
    expect(result.diagnostics.map(d => d.line)).toEqual([3, 5, 5])
    expect(result.diagnostics.every(d => d.code === 'raw-html')).toBe(true)
  })
})
