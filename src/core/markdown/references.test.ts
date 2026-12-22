import { describe, it, expect } from 'vitest'
import { markdownToTypst } from './index'

describe('references', () => {
  it('converts heading labels and empty references', () => {
    const result = markdownToTypst(
      '## Confidentiality {#confidentiality}\n\nThis obligation survives termination; see [](#confidentiality).',
    )
    expect(result.typst).toBe(
      '== Confidentiality <confidentiality>\n\nThis obligation survives termination; see @confidentiality.',
    )
    expect(result.diagnostics).toEqual([])
  })

  it('strips the label after formatted heading content', () => {
    const result = markdownToTypst(
      '### *Deep* title {#deep}\n\nSee [](#deep).',
    )
    expect(result.typst).toBe(
      '=== _Deep_ title <deep>\n\nSee @deep.',
    )
    expect(result.diagnostics).toEqual([])
  })

  it('resolves forward references', () => {
    const result = markdownToTypst(
      'See [](#later).\n\n## Later {#later}',
    )
    expect(result.typst).toBe('See @later.\n\n== Later <later>')
    expect(result.diagnostics).toEqual([])
  })

  it('reports a broken reference with its source line', () => {
    const result = markdownToTypst('Intro\n\nSee [](#missing).')
    expect(result.typst).toBe('Intro\n\nSee ⟨\\#missing⟩.')
    expect(result.diagnostics).toEqual([
      {
        severity: 'error',
        code: 'broken-reference',
        message: 'Reference "#missing" does not match any heading label.',
        line: 3,
      },
    ])
  })

  it('keeps the link text of a broken reference', () => {
    expect(markdownToTypst('See [the clause](#nope).').typst).toBe('See the clause.')
  })

  it('handles a reference to text written with link text', () => {
    const result = markdownToTypst(
      '## Target {#target}\n\nSee [the target](#target) and [](#nope).',
    )
    expect(result.typst).toBe(
      '== Target <target>\n\nSee #link(<target>)[the target] and ⟨\\#nope⟩.',
    )
    expect(result.diagnostics).toMatchObject([
      { severity: 'error', code: 'broken-reference', line: 3 },
    ])
  })

  it('reports duplicate heading labels with the duplicate source line', () => {
    const result = markdownToTypst(
      '## One {#dup}\n\n## Two {#dup}\n\n[](#dup)',
    )
    expect(result.typst).toBe(
      '== One <dup>\n\n== Two <dup>\n\n@dup',
    )
    expect(result.diagnostics).toEqual([
      {
        severity: 'error',
        code: 'duplicate-label',
        message: 'Duplicate heading label "#dup".',
        line: 3,
      },
    ])
  })

  it('reports each duplicate label and broken reference in document order', () => {
    const result = markdownToTypst(
      '## A {#id}\n\n[](#missing)\n\n## B {#id}\n\n## C {#id}',
    )
    expect(result.typst).toContain('== A <id>')
    expect(result.diagnostics.map(d => [d.code, d.line])).toEqual([
      ['broken-reference', 3],
      ['duplicate-label', 5],
      ['duplicate-label', 7],
    ])
    expect(result.diagnostics.every(d => d.severity === 'error')).toBe(true)
  })

  it('does not treat a label marker that is not at the end as a label', () => {
    const result = markdownToTypst('## Title {#id} trailing')
    expect(result.typst).toBe('== Title {\\#id} trailing')
    expect(result.diagnostics).toEqual([])
  })
})
