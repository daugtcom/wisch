import { describe, expect, it, vi } from 'vitest'
import { computeFormulas } from '../formulas'
import { markdownToTypst } from '../markdown'
import type { Diagnostic } from '../diagnostics'
import { escapeMarkdown, fillPlaceholders } from './index'
import type { PlaceholderContext, PlaceholderOptions } from './index'

const preview: PlaceholderOptions = { mode: 'preview' }
const exportMode: PlaceholderOptions = { mode: 'export' }

function fill(
  body: string,
  data: Record<string, unknown>,
  context: Partial<PlaceholderContext> = {},
  options: PlaceholderOptions = preview,
) {
  return fillPlaceholders(
    body,
    {
      data,
      profile: context.profile ?? null,
      locale: context.locale ?? 'en-GB',
      ...(context.currency !== undefined ? { currency: context.currency } : {}),
    },
    options,
  )
}

function lineOf(diagnostic: Diagnostic): number | undefined {
  if (diagnostic.location && 'line' in diagnostic.location) {
    return diagnostic.location.line
  }
  return undefined
}

describe('fillPlaceholders basics', () => {
  it('fills a simple frontmatter field', () => {
    const result = fill('Hello {{ name }}!', { name: 'Acme' })
    expect(result.markdown).toBe('Hello Acme!')
    expect(result.diagnostics).toEqual([])
  })

  it('fills nested fields and profile fields', () => {
    const result = fill(
      'From {{ counterparty.name }} ({{ profile.name }}, {{ profile.address.city }})',
      {
        counterparty: { name: 'Client GmbH' },
        profile: { name: 'Wrong' },
      },
      {
        profile: { name: 'Felix Beer', address: { city: 'Vienna' } },
      },
    )
    expect(result.markdown).toBe('From Client GmbH (Felix Beer, Vienna)')
    expect(result.diagnostics).toEqual([])
  })

  it('does not mutate the input data', () => {
    const data = { name: 'Acme', nested: { value: 1 } }
    fill('{{ name }}', data)
    expect(data).toEqual({ name: 'Acme', nested: { value: 1 } })
  })

  it('reads computed formula results', () => {
    const computed = computeFormulas({
      items: [{ description: 'Website redesign', quantity: 24, unit_price: 150 }],
      tax_rate: 20,
      subtotal: '=sum(items, quantity * unit_price)',
      total: '=subtotal + subtotal * tax_rate / 100',
    })
    expect(computed.diagnostics).toEqual([])
    const result = fill('Total: {{ total | money }}', computed.data, {
      locale: 'de-AT',
      currency: 'EUR',
    })
    expect(result.diagnostics).toEqual([])
    expect(result.markdown).toBe('Total: €\u00a04.320,00')
  })
})

describe('filters', () => {
  it.each([
    ['de-AT', '€\u00a01.234,56'],
    ['en-GB', '€1,234.56'],
  ])('money formats with the document locale (%s)', (locale, expected) => {
    const result = fill(
      '{{ amount | money }}',
      { amount: 1234.56 },
      { locale, currency: 'EUR' },
    )
    expect(result.diagnostics).toEqual([])
    expect(result.markdown).toBe(expected)
  })

  it('money accepts a currency argument and falls back to the currency field', () => {
    const argument = fill(
      '{{ amount | money: "USD" }}',
      { amount: 1234.56 },
      { locale: 'en-GB', currency: 'EUR' },
    )
    expect(argument.markdown).toBe('US$1,234.56')

    const fallback = fill(
      '{{ amount | money }}',
      { amount: 1234.56, currency: 'GBP' },
      { locale: 'de-AT' },
    )
    expect(fallback.diagnostics).toEqual([])
    expect(fallback.markdown).toBe(
      new Intl.NumberFormat('de-AT', { style: 'currency', currency: 'GBP' }).format(
        1234.56,
      ),
    )
  })

  it('money needs a currency and reports an error otherwise', () => {
    const result = fill('{{ amount | money }}', { amount: 10 })
    expect(result.diagnostics).toHaveLength(1)
    expect(result.diagnostics[0]).toMatchObject({
      severity: 'error',
      code: 'liquid-error',
      source: 'placeholder',
    })
  })

  it.each([
    ['de-AT', '21. Dezember 2026'],
    ['en-GB', '21 December 2026'],
  ])('date formats ISO dates with long style default (%s)', (locale, expected) => {
    const result = fill('Date: {{ date | date }}', { date: '2026-12-21' }, { locale })
    expect(result.diagnostics).toEqual([])
    expect(result.markdown).toBe(`Date: ${expected}`)
  })

  it('date supports style arguments in both locales', () => {
    expect(
      fill('Date: {{ date | date: "short" }}', { date: '2026-12-21' }, { locale: 'de-AT' })
        .markdown,
    ).toBe('Date: 21.12.26')
    expect(
      fill('Date: {{ date | date: "medium" }}', { date: '2026-12-21' }, { locale: 'en-GB' })
        .markdown,
    ).toBe('Date: 21 Dec 2026')
    expect(
      fill('Date: {{ date | date: "full" }}', { date: '2026-12-21' }, { locale: 'en-GB' })
        .markdown,
    ).toBe('Date: Monday, 21 December 2026')
  })

  it('date rejects invalid dates and styles', () => {
    expect(fill('{{ date | date }}', { date: '2026-02-30' }).diagnostics[0]).toMatchObject({
      severity: 'error',
      code: 'liquid-error',
    })
    expect(fill('{{ date | date: "huge" }}', { date: '2026-12-21' }).diagnostics[0]).toMatchObject({
      severity: 'error',
      code: 'liquid-error',
    })
  })

  it.each([
    ['de-AT', '1\u00a0234,56'],
    ['en-GB', '1,234.56'],
  ])('number formats with the document locale (%s)', (locale, expected) => {
    const result = fill('{{ amount | number }}', { amount: 1234.56 }, { locale })
    expect(result.diagnostics).toEqual([])
    expect(result.markdown).toBe(expected)
  })

  it('number supports fraction digit arguments', () => {
    expect(
      fill('{{ amount | number: 2 }}', { amount: 1234.5 }, { locale: 'de-AT' })
        .markdown,
    ).toBe('1\u00a0234,50')
    expect(
      fill('{{ amount | number: 1, 3 }}', { amount: 1234.5678 }, { locale: 'en-GB' })
        .markdown,
    ).toBe('1,234.568')
  })

  it('unknown filters are rejected by strict filters', () => {
    const result = fill('{{ name | nope }}', { name: 'Acme' })
    expect(result.diagnostics).toHaveLength(1)
    expect(result.diagnostics[0]).toMatchObject({
      severity: 'error',
      code: 'liquid-error',
    })
  })
})

describe('escaping inserted values', () => {
  it.each([
    ['*Star* GmbH', '\\*Star\\* GmbH'],
    ['[x](y)', '\\[x\\]\\(y\\)'],
    ['# Title', '\\# Title'],
    ['1. item', '1\\. item'],
    ['<b>', '\\<b\\>'],
    ['a | b', 'a \\| b'],
    ['~~gone~~', '\\~\\~gone\\~\\~'],
    ['- item', '\\- item'],
    ['+ item', '\\+ item'],
    ['code `x`', 'code \\`x\\`'],
    ['A & B', 'A \\& B'],
    ['user@example.com', 'user\\@example.com'],
    ['C:\\temp', 'C:\\\\temp'],
  ])('escapes %s', (value, expected) => {
    const result = fill('{{ value }}', { value })
    expect(result.diagnostics).toEqual([])
    expect(result.markdown).toBe(expected)
  })

  it('keeps ordinary dots and hyphens in numbers readable', () => {
    expect(
      fill('{{ amount | money }}', { amount: 1234.56 }, { locale: 'de-AT', currency: 'EUR' })
        .markdown,
    ).toBe('€\u00a01.234,56')
    expect(fill('{{ value }}', { value: '2026-12-21' }).markdown).toBe('2026-12-21')
  })

  it('escapes values inside loops and filters', () => {
    const result = fill(
      '{% for item in items %}\n- {{ item.name | upcase }}\n{% endfor %}',
      { items: [{ name: '*Star* GmbH' }, { name: '[x](y)' }] },
    )
    expect(result.diagnostics).toEqual([])
    expect(result.markdown).toBe('- \\*STAR\\* GMBH\n- \\[X\\]\\(Y\\)\n')
  })

  it('does not escape values inside Liquid conditions', () => {
    const result = fill(
      '{% if name == "*Star* GmbH" %}Match: {{ name }}{% else %}No match{% endif %}',
      { name: '*Star* GmbH' },
    )
    expect(result.diagnostics).toEqual([])
    expect(result.markdown).toBe('Match: \\*Star\\* GmbH')
  })

  it('prints *Star* GmbH literally in Typst instead of emphasis', () => {
    const filled = fill('Client: {{ name }}', { name: '*Star* GmbH' })
    expect(filled.markdown).toBe('Client: \\*Star\\* GmbH')

    const typst = markdownToTypst(filled.markdown)
    expect(typst.diagnostics).toEqual([])
    expect(typst.typst).toBe('Client: \\*Star\\* GmbH')
    expect(typst.typst).toContain('\\*Star\\*')
    expect(typst.typst).not.toContain('*Star*')
  })

  it('keeps links, headings, list markers and HTML as plain text in Typst', () => {
    const cases: Array<[string, string]> = [
      ['[x](y)', '\\[x\\](y)'],
      ['# Title', '\\# Title'],
      ['1. item', '1\\. item'],
      ['<b>', '\\<b\\>'],
    ]
    for (const [value, expectedTypst] of cases) {
      const filled = fill('{{ value }}', { value })
      const converted = markdownToTypst(filled.markdown)
      expect(converted.diagnostics).toEqual([])
      expect(converted.typst).toBe(expectedTypst)
    }
  })

  it('exposes escapeMarkdown', () => {
    expect(escapeMarkdown('hello *world*')).toBe('hello \\*world\\*')
  })
})

describe('blank and unknown placeholders', () => {
  it('reports blank and unknown placeholders with 1-based line numbers', () => {
    const body = [
      'Name: {{ name }}',
      'Client: {{ counterparty.name }}',
      'Empty: {{ empty_field }}',
      'Null: {{ nothing }}',
      'Undefined: {{ undefined_field }}',
    ].join('\n')
    const result = fill(body, {
      name: 'Acme',
      counterparty: {},
      empty_field: '',
      nothing: null,
      undefined_field: undefined,
    })

    expect(result.diagnostics.map((d) => [d.code, lineOf(d), d.source])).toEqual([
      ['unknown-placeholder', 2, 'placeholder'],
      ['blank-placeholder', 3, 'placeholder'],
      ['blank-placeholder', 4, 'placeholder'],
      ['blank-placeholder', 5, 'placeholder'],
    ])
    expect(result.markdown).toBe(
      [
        'Name: Acme',
        'Client: ⟨counterparty.name⟩',
        'Empty: ⟨empty_field⟩',
        'Null: ⟨nothing⟩',
        'Undefined: ⟨undefined_field⟩',
      ].join('\n'),
    )
    for (const diagnostic of result.diagnostics) {
      expect(diagnostic).toMatchObject({
        severity: 'error',
        source: 'placeholder',
      })
      expect(diagnostic.message.length).toBeGreaterThan(0)
    }
  })

  it('reports profile.name as unknown when no profile is selected', () => {
    const result = fill('Signer: {{ profile.name }}', {}, { profile: null })
    expect(result.diagnostics).toHaveLength(1)
    expect(result.diagnostics[0].code).toBe('unknown-placeholder')
    expect(lineOf(result.diagnostics[0])).toBe(1)
    expect(result.markdown).toBe('Signer: ⟨profile.name⟩')
  })

  it('reports blank and unknown markers in export mode too', () => {
    const body = '{{ missing }}\n{{ blank_field }}'
    const data = { blank_field: null }
    const previewResult = fill(body, data, {}, preview)
    const exportResult = fill(body, data, {}, exportMode)

    expect(exportResult.diagnostics.map((d) => d.code)).toEqual([
      'unknown-placeholder',
      'blank-placeholder',
    ])
    expect(exportResult.markdown).toBe('⟨missing⟩\n⟨blank_field⟩')
    expect(exportResult.markdown).toBe(previewResult.markdown)
  })

  it('reports the line of a placeholder inside a loop and table', () => {
    const body = [
      '| A | B |',
      '| --- | --- |',
      '{% for item in items %}',
      '| {{ item.name }} | {{ item.missing }} |',
      '{% endfor %}',
    ].join('\n')
    const result = fill(body, { items: [{ name: 'One' }, { name: 'Two' }] })
    expect(result.diagnostics).toHaveLength(1)
    expect(result.diagnostics[0]).toMatchObject({
      code: 'unknown-placeholder',
      location: { line: 4 },
    })
    expect(result.markdown).toContain('| One | ⟨item.missing⟩ |')
    expect(result.markdown).toContain('| Two | ⟨item.missing⟩ |')
  })

  it('ignores blank/unknown variables in conditions and loops', () => {
    const result = fill(
      '{% if discount %}Discount {{ discount }}%{% endif %}{% for item in missing_list %}{{ item }}{% endfor %}',
      {},
    )
    expect(result.diagnostics).toEqual([])
    expect(result.markdown).toBe('')
  })
})

describe('loops and conditions', () => {
  it('renders the pricing table example from the spec as a valid GFM table', () => {
    const computed = computeFormulas({
      items: [
        { description: 'Website redesign', quantity: 24, unit_price: 150 },
        { description: 'Support', quantity: 2, unit_price: 75 },
      ],
      tax_rate: 20,
      subtotal: '=sum(items, quantity * unit_price)',
      tax: '=round(subtotal * tax_rate / 100, 2)',
      total: '=subtotal + tax',
      discount: 10,
    })
    expect(computed.diagnostics).toEqual([])

    const body = [
      '| Description | Quantity | Unit price |',
      '| --- | --- | --- |',
      '{% for item in items %}',
      '| {{ item.description }} | {{ item.quantity }} | {{ item.unit_price | money }} |',
      '{% endfor %}',
      '',
      '{% if discount %}Includes a {{ discount }}% discount.{% endif %}',
      'Total: {{ total | money }}',
    ].join('\n')

    const result = fill(
      body,
      computed.data,
      { locale: 'de-AT', currency: 'EUR' },
      exportMode,
    )
    expect(result.diagnostics).toEqual([])

    expect(result.markdown).toContain(
      '| Website redesign | 24 | €\u00a0150,00 |\n| Support | 2 | €\u00a075,00 |',
    )
    expect(result.markdown).toContain('Includes a 10% discount.')
    expect(result.markdown).toContain('Total: €\u00a04.500,00')

    const converted = markdownToTypst(result.markdown)
    expect(converted.diagnostics).toEqual([])
    expect(converted.typst).toContain('#table(columns: 3')
    expect(converted.typst).toContain('[Website redesign]')
    expect(converted.typst).toContain('[Support]')
  })

  it('renders the format-guide proposal table with the inline loop tag', () => {
    const computed = computeFormulas({
      items: [
        { description: 'Discovery workshop', quantity: 1, unit_price: 900 },
        { description: 'Design and build', quantity: 24, unit_price: 150 },
      ],
      subtotal: '=sum(items, quantity * unit_price)',
      tax_rate: 20,
      tax: '=round(subtotal * tax_rate / 100, 2)',
      total: '=subtotal + tax',
    })
    const body = [
      '# Proposal for {{ recipient.name }}',
      '',
      '| Item | Quantity | Unit price |',
      '|---|---|---|',
      '{% for item in items %}| {{ item.description }} | {{ item.quantity | number }} | {{ item.unit_price | money }} |',
      '{% endfor %}',
      '',
      'Subtotal: {{ subtotal | money }}',
      'Tax ({{ tax_rate | number }}%): {{ tax | money }}',
      'Total: {{ total | money }}',
    ].join('\n')
    const result = fill(
      body,
      { ...computed.data, recipient: { name: 'Alex Carter' } },
      { locale: 'en-GB', currency: 'EUR' },
      exportMode,
    )
    expect(result.diagnostics).toEqual([])
    expect(result.markdown).toContain(
      '| Item | Quantity | Unit price |\n|---|---|---|\n| Discovery workshop | 1 | €900.00 |\n| Design and build | 24 | €150.00 |\n\nSubtotal: €4,500.00\nTax (20%): €900.00\nTotal: €5,400.00',
    )
    const converted = markdownToTypst(result.markdown)
    expect(converted.diagnostics).toEqual([])
    expect(converted.typst).toContain('#table(columns: 3')
  })

  it('supports if/else, unless and forloop fields', () => {
    expect(
      fill('{% if show %}Yes{% else %}No{% endif %}', { show: false }).markdown,
    ).toBe('No')
    expect(
      fill('{% unless hide %}Shown{% endunless %}', { hide: false }).markdown,
    ).toBe('Shown')
    expect(
      fill(
        '{% for item in items %}{{ forloop.index }}. {{ item }}{% if forloop.last %}!{% endif %} {% endfor %}',
        { items: ['a', 'b'] },
      ).markdown,
    ).toBe('1. a 2. b! ')
  })

  it('does not execute functions or getters from input data', () => {
    const fn = vi.fn<() => string>(() => 'executed')
    const getter = vi.fn<() => string>(() => 'from getter')
    const data: Record<string, unknown> = { fn, name: 'Acme' }
    const nested: Record<string, unknown> = {}
    Object.defineProperty(nested, 'value', {
      enumerable: true,
      get: getter,
    })
    data.nested = nested
    Object.defineProperty(data, 'toString', {
      value: 'not a function',
      enumerable: true,
    })

    const result = fill(
      '{{ fn }}{{ nested.value }}{{ constructor }}{{ name.toString }}',
      data,
    )
    expect(fn).not.toHaveBeenCalled()
    expect(getter).not.toHaveBeenCalled()
    expect(result.diagnostics.map((d) => d.code)).toEqual([
      'unknown-placeholder',
      'unknown-placeholder',
      'unknown-placeholder',
      'unknown-placeholder',
    ])
  })
})

describe('sandboxing and limits', () => {
  it.each(['include', 'render', 'layout'])('rejects the %s tag', (tag) => {
    const body = `before {% ${tag} "secret.md" %} after`
    const result = fill(body, {})
    expect(result.diagnostics).toHaveLength(1)
    expect(result.diagnostics[0]).toMatchObject({
      severity: 'error',
      code: 'liquid-error',
      source: 'placeholder',
    })
    expect(result.diagnostics[0].message).toContain(tag)
    expect(result.markdown).toBe(body)
  })

  it('rejects include tags nested in block tags', () => {
    const result = fill('{% if true %}{% include "secret.md" %}{% endif %}', {})
    expect(result.diagnostics).toHaveLength(1)
    expect(result.diagnostics[0].severity).toBe('error')
    expect(result.diagnostics[0].code).toBe('liquid-error')
  })

  it('reports Liquid syntax errors as diagnostics instead of throwing', () => {
    const result = fill('{% for item in items %}oops', {})
    expect(result.diagnostics).toHaveLength(1)
    expect(result.diagnostics[0]).toMatchObject({
      severity: 'error',
      code: 'liquid-error',
    })
  })

  it('limits loop iterations', () => {
    const result = fill(
      '{% for i in (1..10001) %}{% endfor %}',
      {},
    )
    expect(result.diagnostics).toHaveLength(1)
    expect(result.diagnostics[0].code).toBe('liquid-error')
    expect(result.diagnostics[0].message).toContain('Loop iteration limit')
  })

  it('limits output size', () => {
    const result = fill(
      '{% for i in (1..10000) %}{{ "123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890" }}{% endfor %}',
      {},
    )
    expect(result.diagnostics).toHaveLength(1)
    expect(result.diagnostics[0].code).toBe('liquid-error')
    // Under load the time limit can trip before the size limit; both are safe refusals.
    expect(result.diagnostics[0].message).toMatch(/Output size limit|time limit|exceed/i)
  })

  it('keeps raw blocks literal and does not trim inside them', () => {
    const result = fill(
      '{% raw %}\n{{ name }}\n{% if x %}\n{% endraw %}\n{{ name }}',
      { name: 'Acme' },
    )
    expect(result.diagnostics).toEqual([])
    expect(result.markdown).toBe('\n{{ name }}\n{% if x %}\n\nAcme')
  })
})
