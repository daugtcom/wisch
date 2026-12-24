import { describe, it, expect } from 'vitest'
import { markdownToTypst } from './index'

describe('directives', () => {
  it('converts ::pagebreak to #pagebreak()', () => {
    const result = markdownToTypst('Before\n\n::pagebreak\n\nAfter')
    expect(result.typst).toBe('Before\n\n#pagebreak()\n\nAfter')
    expect(result.diagnostics).toEqual([])
  })

  it('converts :::signatures with all attributes', () => {
    const result = markdownToTypst(
      ':::signatures\n::signature{party="Acme GmbH" name="Felix Beer" role="Managing Director"}\n:::',
    )
    expect(result.typst).toBe(
      '#wisch-signatures(((party: "Acme GmbH", name: "Felix Beer", role: "Managing Director"),))',
    )
    expect(result.diagnostics).toEqual([])
  })

  it('converts multiple signatures and maps missing attributes to none', () => {
    const result = markdownToTypst(
      ':::signatures\n::signature{party="Acme GmbH" name="Felix Beer" role="Managing Director"}\n::signature{party="Counterparty Ltd"}\n::signature\n:::',
    )
    expect(result.typst).toBe(
      '#wisch-signatures(((party: "Acme GmbH", name: "Felix Beer", role: "Managing Director"), (party: "Counterparty Ltd", name: none, role: none), (party: none, name: none, role: none)))',
    )
    expect(result.diagnostics).toEqual([])
  })

  it('keeps empty signature attributes as empty strings', () => {
    const result = markdownToTypst(
      ':::signatures\n::signature{party="" name="Felix Beer" role=""}\n:::',
    )
    expect(result.typst).toBe(
      '#wisch-signatures(((party: "", name: "Felix Beer", role: ""),))',
    )
    expect(result.diagnostics).toEqual([])
  })

  it('string-escapes signature attribute values', () => {
    const result = markdownToTypst(
      String.raw`:::signatures
::signature{party='A "Quoted" \\ B'}
:::`,
    )
    expect(result.typst).toBe(
      '#wisch-signatures(((party: "A \\"Quoted\\" \\\\ B", name: none, role: none),))',
    )
    expect(result.diagnostics).toEqual([])
  })

  it('resolves Markdown escapes from filled placeholders in attributes', () => {
    const result = markdownToTypst(':::signatures\n::signature{party="Orchard \\& Co\\." name="a\\b"}\n:::')
    expect(result.typst).toBe('#wisch-signatures(((party: "Orchard & Co.", name: "a\\\\b", role: none),))')
  })

  it('handles empty :::signatures', () => {
    const result = markdownToTypst(':::signatures\n:::')
    expect(result.typst).toBe('#wisch-signatures(())')
    expect(result.diagnostics).toEqual([])
  })

  it('warns on an unknown container directive and keeps its content', () => {
    const result = markdownToTypst(
      ':::warning\nKeep this text.\n:::',
    )
    expect(result.typst).toBe('Keep this text.')
    expect(result.diagnostics).toEqual([
      {
        severity: 'warning',
        code: 'unknown-directive',
        message: 'Unknown directive ":::warning"; content kept as text.',
        line: 1,
      },
    ])
  })

  it('keeps formatted markdown content inside an unknown container', () => {
    const result = markdownToTypst(
      'Intro\n\n:::note\nKeep *this* text.\n:::',
    )
    expect(result.typst).toBe('Intro\n\nKeep _this_ text.')
    expect(result.diagnostics).toMatchObject([
      { severity: 'warning', code: 'unknown-directive', line: 3 },
    ])
  })

  it('warns on an unknown leaf directive', () => {
    const result = markdownToTypst('Intro\n\n::toc')
    expect(result.typst).toBe('Intro')
    expect(result.diagnostics).toEqual([
      {
        severity: 'warning',
        code: 'unknown-directive',
        message: 'Unknown directive "::toc"; content kept as text.',
        line: 3,
      },
    ])
  })

  it('keeps leaf directive content as text', () => {
    const result = markdownToTypst('::unknown[some content]')
    expect(result.typst).toBe('some content')
    expect(result.diagnostics).toMatchObject([
      { severity: 'warning', code: 'unknown-directive', line: 1 },
    ])
  })

  it('warns on an unknown inline text directive and keeps its content', () => {
    const result = markdownToTypst('See :unknown[the note] here.')
    expect(result.typst).toBe('See the note here.')
    expect(result.diagnostics).toEqual([
      {
        severity: 'warning',
        code: 'unknown-directive',
        message: 'Unknown directive ":unknown"; content kept as text.',
        line: 1,
      },
    ])
  })

  it('keeps times, ratios and words with a colon as typed', () => {
    for (const text of ['Meeting at 10:30 tomorrow.', 'Open 09:00-17:30', 'Ratio 1:2', 'Note:important']) {
      const result = markdownToTypst(text)
      expect(result.typst).toBe(text)
      expect(result.diagnostics).toEqual([])
    }
  })

  it('warns on ::signature outside :::signatures', () => {
    const result = markdownToTypst('::signature{party="Acme"}')
    expect(result.typst).toBe('')
    expect(result.diagnostics).toMatchObject([
      { severity: 'warning', code: 'unknown-directive', line: 1 },
    ])
  })

  it('warns on an unknown directive inside :::signatures', () => {
    const result = markdownToTypst(
      ':::signatures\n::signature{party="Acme"}\n::other\n:::',
    )
    expect(result.typst).toBe(
      '#wisch-signatures(((party: "Acme", name: none, role: none),))',
    )
    expect(result.diagnostics).toMatchObject([
      { severity: 'warning', code: 'unknown-directive', line: 3 },
    ])
  })
})
