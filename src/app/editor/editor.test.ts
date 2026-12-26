import { Text } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { parseDocument } from '../../core/frontmatter'
import { MemoryWorkspace } from '../../core/storage'
import { analyzeEditorSource } from '../analyze-typescript'
import { changedRange, lintProblems, problemSpan } from './diagnostics'
import { frontmatterFieldLine, frontmatterTextOf } from './frontmatter-lines'
import { placeholderMarks, scanDirectives, scanLiquid } from './liquid'

/** Analyses `source` as the editor does, in a workspace holding only `files`. */
async function analyze(source: string, path: string, files: Record<string, string> = {}) {
  const provider = new MemoryWorkspace(files).open()
  return analyzeEditorSource(provider, undefined, path, source)
}

function docOf(source: string): Text {
  return Text.of(source.split('\n'))
}

describe('scanLiquid', () => {
  it('finds output and tag tokens in the body with exact offsets and lines', () => {
    const source = [
      '---',
      'title: {{ not-liquid }}',
      '---',
      'Dear {{ recipient.name | upcase }}, {%- if vip -%}VIP{%- endif -%}',
      'Tail',
    ].join('\n')
    const tokens = scanLiquid(source)
    expect(tokens.map(token => [token.kind, token.line, token.content])).toEqual([
      ['output', 4, 'recipient.name | upcase'],
      ['tag', 4, 'if vip'],
      ['tag', 4, 'endif'],
    ])
    const [output, ifTag] = tokens
    expect(source.slice(output.from, output.to)).toBe('{{ recipient.name | upcase }}')
    expect(output.path).toBe('recipient.name')
    expect(output.contentFrom).toBe(output.from + 3)
    expect(source.slice(output.contentFrom, output.contentTo)).toBe('recipient.name | upcase')
    expect(source.slice(ifTag.from, ifTag.to)).toBe('{%- if vip -%}')
    expect(ifTag.keyword).toBe('if')
    expect(ifTag.content).toBe('if vip')
    expect(tokens[2].keyword).toBe('endif')
  })

  it('skips raw and comment block bodies but keeps their tags', () => {
    const source = [
      '{% raw %}{{ ignored }} and {% if x %}{% endraw %}',
      '{% comment %}{{ alsoIgnored }}{% endcomment %}',
      '{{ kept }}',
    ].join('\n')
    const tokens = scanLiquid(source)
    expect(tokens.map(token => token.content)).toEqual([
      'raw',
      'endraw',
      'comment',
      'endcomment',
      'kept',
    ])
    expect(tokens.every(token => token.line >= 1)).toBe(true)
    expect(tokens.at(-1)?.line).toBe(3)
  })

  it('ignores unclosed delimiters and strips no dashes from expressions', () => {
    const tokens = scanLiquid('{{ -1 }}\n{{ unclosed\n{% broken')
    expect(tokens.map(token => token.content)).toEqual(['-1'])
    expect(tokens[0].path).toBeUndefined()
  })

  it('handles an unclosed frontmatter block as body text', () => {
    const source = '---\n{{ field }}\n'
    const tokens = scanLiquid(source)
    expect(tokens.map(token => token.content)).toEqual(['field'])
  })
})

describe('scanDirectives', () => {
  it('finds block directives and skips frontmatter and fenced code', () => {
    const source = [
      '---',
      'title: "::pagebreak"',
      '---',
      '# Offer',
      '',
      '::pagebreak',
      '',
      ':::signatures',
      '::signature{party="Acme" name="Alex"}',
      ':::',
      '',
      '```md',
      '::pagebreak',
      '```',
    ].join('\n')
    const directives = scanDirectives(source)
    expect(directives.map(directive => [directive.line, directive.name])).toEqual([
      [6, 'pagebreak'],
      [8, 'signatures'],
      [9, 'signature'],
      [10, undefined],
    ])
    const [pagebreak, signatures, signature, close] = directives
    expect(source.slice(pagebreak.from, pagebreak.to)).toBe('::pagebreak')
    expect(source.slice(signatures.from, signatures.to)).toBe(':::signatures')
    expect(source.slice(signature.nameFrom!, signature.nameTo!)).toBe('signature')
    expect(source.slice(signature.attrsFrom!, signature.attrsTo!)).toBe('{party="Acme" name="Alex"}')
    expect(signature.attrsFrom).toBe(signature.nameTo)
    expect(source.slice(close.fenceFrom, close.fenceTo)).toBe(':::')
    expect(close.to).toBe(close.from + 3)
  })
})

describe('frontmatterFieldLine', () => {
  const source = [
    '---',
    'title: Offer',
    'items:',
    '  - { description: Site, quantity: 2, unit_price: 100 }',
    'tax_rate: 20',
    'subtotal: =sum(items, quantity * unit_price)',
    'total: =subtotal + missing_field',
    '---',
    'Body',
    '',
  ].join('\n')

  it('locates top-level, nested and list item keys with file line numbers', () => {
    const parsed = parseDocument(source, 'offer.md')
    const text = frontmatterTextOf(source)
    expect(frontmatterFieldLine(parsed.yamlDocument, text, 'title')).toBe(2)
    expect(frontmatterFieldLine(parsed.yamlDocument, text, 'items.0.unit_price')).toBe(4)
    expect(frontmatterFieldLine(parsed.yamlDocument, text, 'total')).toBe(7)
    expect(frontmatterFieldLine(null, text, 'title')).toBeUndefined()
    expect(frontmatterFieldLine(parsed.yamlDocument, text, 'missing.path')).toBeUndefined()
  })
})

describe('placeholder marks', () => {
  it('marks blank and unknown placeholders without marking resolving or loop placeholders', async () => {
    const source = [
      '---',
      'title: Invoice',
      'recipient:',
      '  name:',
      '---',
      'Dear {{ recipient.name }} and {{ title }}, see {{ unknown.field }}.',
      '{% for item in items %}',
      '- {{ item.name }}',
      '{% endfor %}',
    ].join('\n')
    const analyzed = await analyze(source, 'invoice.md')
    const slices = analyzed.placeholders.map(mark => ({
      text: source.slice(mark.from, mark.to),
      status: mark.status,
    }))
    expect(slices).toEqual([
      { text: '{{ recipient.name }}', status: 'blank' },
      { text: '{{ unknown.field }}', status: 'unknown' },
    ])
    expect(analyzed.problems).toEqual(expect.arrayContaining([
      expect.objectContaining({ severity: 'error', code: 'blank-placeholder', line: 6 }),
      expect.objectContaining({ severity: 'error', code: 'unknown-placeholder', line: 6 }),
    ]))
  })

  it('resolves placeholders with data and the selected profile', async () => {
    const source = '---\ntitle: Invoice\n---\nHello {{ profile.name }} at {{ title }}.\n'
    const withProfile = await analyze(source.replace('title:', 'profile: acme\ntitle:'), 'invoice.md', {
      'profiles/acme.json': JSON.stringify({ name: 'Acme' }),
    })
    expect(withProfile.placeholders).toEqual([])
    expect(withProfile.problems.filter(problem => (problem.code ?? '').includes('placeholder'))).toEqual([])

    const withoutProfile = await analyze(source, 'invoice.md')
    expect(withoutProfile.placeholders.map(mark => mark.status)).toEqual(['unknown'])
    expect(withoutProfile.problems).toEqual([
      expect.objectContaining({ code: 'unknown-placeholder', line: 4 }),
    ])
  })

  it('maps duplicate placeholders on one line and ignores non-output diagnostics', async () => {
    const source = '---\ntitle: T\n---\n{{ name }} and {{ name }}.\n'
    const diagnostics = [
      {
        severity: 'error' as const,
        code: 'blank-placeholder',
        message: 'Placeholder "name" is blank.',
        source: 'placeholder' as const,
        location: { line: 1 },
      },
    ]
    const marks = placeholderMarks(source, 4, diagnostics)
    expect(marks).toHaveLength(2)
    expect(marks.map(mark => source.slice(mark.from, mark.to))).toEqual(['{{ name }}', '{{ name }}'])
  })
})

describe('analyzeEditorSource export gate problems', () => {
  it('reports malformed YAML and broken references on their source lines', async () => {
    const malformed = await analyze('---\ntitle: : bad\n---\nText\n', 'a.md')
    expect(malformed.problems).toEqual([
      expect.objectContaining({ severity: 'error', code: 'malformed-yaml', line: 2 }),
    ])

    const broken = await analyze('---\ntitle: T\n---\n# Heading\n\nSee [](#missing).\n', 'a.md')
    expect(broken.problems).toEqual([
      expect.objectContaining({ severity: 'error', code: 'broken-reference', line: 6 }),
    ])
  })

  it('reports formula errors on the frontmatter line of the field', async () => {
    const source = [
      '---',
      'title: Offer',
      'subtotal: 10',
      'total: =subtotal + missing_field',
      '---',
      'Body',
      '',
    ].join('\n')
    const analyzed = await analyze(source, 'offer.md')
    expect(analyzed.problems).toEqual([
      expect.objectContaining({
        severity: 'error',
        code: 'formula-unknown-field',
        message: 'Unknown field "missing_field".',
        line: 4,
      }),
    ])
  })

  it('keeps frontmatter and markdown warning lines aligned', async () => {
    const analyzed = await analyze('---\ntitle: T\n---\n\n::unknown\n', 'a.md')
    expect(analyzed.problems).toEqual([
      expect.objectContaining({ severity: 'warning', code: 'unknown-directive', line: 5 }),
    ])
  })
})

describe('editor diagnostic spans', () => {
  const doc = docOf('---\ntitle: Offer\n---\n  Indented line\n\nLast line')

  it('maps a 1-based line to the trimmed line span', () => {
    expect(problemSpan(doc, 4)).toEqual({ from: 23, to: 36 })
    expect(problemSpan(doc, 2)).toEqual({ from: 4, to: 16 })
    expect(problemSpan(doc, undefined)).toBeNull()
  })

  it('clamps lines past the end and handles blank lines', () => {
    expect(problemSpan(doc, 999)).toEqual({ from: 38, to: 47 })
    const withBlank = docOf('a\n\nb')
    expect(problemSpan(withBlank, 2)).toEqual({ from: 2, to: 2 })
    expect(lintProblems(doc, [
      { severity: 'error', message: 'bad', line: 4 },
      { severity: 'warning', message: 'no line' },
    ])).toEqual([
      { from: 23, to: 36, severity: 'error', message: 'bad' },
    ])
  })

  it('finds the changed range between two versions', () => {
    expect(changedRange('abc', 'abc')).toBeNull()
    expect(changedRange('hello world', 'hello brave world')).toEqual({ from: 6, to: 12 })
    const removed = changedRange('hello brave world', 'hello world')
    expect(removed).not.toBeNull()
    expect(removed!.to).toBeGreaterThan(removed!.from)
    expect(changedRange('same', '')).toBeNull()
    expect(changedRange('', 'new')).toEqual({ from: 0, to: 3 })
    expect(changedRange('', '')).toBeNull()
  })
})
