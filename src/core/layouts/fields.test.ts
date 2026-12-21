import { describe, expect, it } from 'vitest'
import { canExport } from '../diagnostics'
import { computeFormulas } from '../formulas'
import {
  INVALID_LAYOUT_FIELDS_CODE,
  isValidIsoDate,
  parseLayoutFields,
  validateAgainstLayout,
  type LayoutDeclaration,
} from './index'

/** Wraps YAML in the leading `// ---` comment block of a layout file. */
function layout(yaml: string, tail = '\n#set page(margin: 20mm)\n'): string {
  const lines = yaml.split('\n').map(line => (line === '' ? '//' : `// ${line}`))
  return ['// ---', ...lines, '// ---', ...tail.split('\n')].join('\n')
}

function declarationOf(yaml: string): LayoutDeclaration {
  const parsed = parseLayoutFields(layout(yaml))
  expect(parsed.diagnostics).toEqual([])
  return parsed.declaration
}

describe('parseLayoutFields', () => {
  it('parses every field type, options, nested fields and profile fields', () => {
    const { declaration, diagnostics } = parseLayoutFields(
      layout(`fields:
  title: string
  body: { type: text, required: true, label: Body, help: Long text, default: Hello }
  amount: { type: number, required: true, default: 0 }
  date: { type: date }
  paid: { type: boolean, default: false }
  recipient.name: { type: string, required: true, label: Recipient }
  items:
    type: list
    required: true
    of:
      description: string
      quantity: { type: number, required: true }
      unit_price: number
  billing:
    type: object
    fields:
      email: string
      vat_id: { type: string }
profile:
  name: { type: string, required: true }
  address: text`),
    )

    expect(diagnostics).toEqual([])
    expect(declaration).toEqual({
      fields: {
        title: { type: 'string', required: false },
        body: {
          type: 'text',
          required: true,
          label: 'Body',
          help: 'Long text',
          default: 'Hello',
        },
        amount: { type: 'number', required: true, default: 0 },
        date: { type: 'date', required: false },
        paid: { type: 'boolean', required: false, default: false },
        recipient: {
          type: 'object',
          required: false,
          fields: {
            name: { type: 'string', required: true, label: 'Recipient' },
          },
        },
        items: {
          type: 'list',
          required: true,
          of: {
            description: { type: 'string', required: false },
            quantity: { type: 'number', required: true },
            unit_price: { type: 'number', required: false },
          },
        },
        billing: {
          type: 'object',
          required: false,
          fields: {
            email: { type: 'string', required: false },
            vat_id: { type: 'string', required: false },
          },
        },
      },
      profile: {
        name: { type: 'string', required: true },
        address: { type: 'text', required: false },
      },
    })
  })

  it('returns an empty declaration when there is no leading block', () => {
    expect(parseLayoutFields('#set page()\n= Hello').diagnostics).toEqual([])
    expect(parseLayoutFields('#set page()\n= Hello').declaration).toEqual({
      fields: {},
      profile: {},
    })

    const later = parseLayoutFields(
      '#set page()\n// ---\n// fields:\n//   title: string\n// ---\n',
    )
    expect(later.declaration).toEqual({ fields: {}, profile: {} })
    expect(later.diagnostics).toEqual([])
  })

  it('accepts an empty block', () => {
    expect(parseLayoutFields('// ---\n// ---\n#set page()\n')).toEqual({
      declaration: { fields: {}, profile: {} },
      diagnostics: [],
    })
  })

  it('reports malformed YAML in the block with a line and never throws', () => {
    const source = layout('fields:\n  title: { type: string')
    const result = parseLayoutFields(source)
    expect(result.declaration).toEqual({ fields: {}, profile: {} })
    expect(result.diagnostics.length).toBeGreaterThan(0)
    for (const diagnostic of result.diagnostics) {
      expect(diagnostic).toMatchObject({
        severity: 'error',
        code: INVALID_LAYOUT_FIELDS_CODE,
        source: 'layout',
      })
      expect(diagnostic.location).toEqual({ line: expect.any(Number) })
      if (diagnostic.location && 'line' in diagnostic.location) {
        expect(diagnostic.location.line).toBeGreaterThan(1)
      }
    }
  })

  it('reports an unclosed block on line 1', () => {
    const result = parseLayoutFields('// ---\n// fields:\n//   title: string\n#set page()\n')
    expect(result.declaration).toEqual({ fields: {}, profile: {} })
    expect(result.diagnostics).toHaveLength(1)
    expect(result.diagnostics[0]).toMatchObject({
      severity: 'error',
      code: INVALID_LAYOUT_FIELDS_CODE,
      source: 'layout',
      location: { line: 1 },
    })

    const eof = parseLayoutFields('// ---\n// fields:\n//   title: string\n')
    expect(eof.diagnostics[0]).toMatchObject({ location: { line: 1 } })
  })

  it('rejects a non-mapping root without throwing', () => {
    for (const yaml of ['- title', '- date', 'just a string', '42']) {
      const result = parseLayoutFields(layout(yaml))
      expect(result.declaration).toEqual({ fields: {}, profile: {} })
      expect(result.diagnostics).toHaveLength(1)
      expect(result.diagnostics[0]).toMatchObject({
        severity: 'error',
        code: INVALID_LAYOUT_FIELDS_CODE,
        source: 'layout',
        location: { line: 2 },
      })
    }
  })

  it('reports an invalid declaration with the line of the problem', () => {
    const cases: { yaml: string; line: number; message: RegExp }[] = [
      {
        yaml: 'fields:\n  title: { type: integer }',
        line: 3,
        message: /Expected a field type/,
      },
      {
        yaml: 'fields:\n  title: integer',
        line: 3,
        message: /Expected a field type/,
      },
      {
        yaml: 'fields:\n  title: { type: string, required: true, unknown: yes }',
        line: 3,
        message: /Unknown property "unknown"/,
      },
      {
        yaml: 'fields:\n  title: { required: true }',
        line: 3,
        message: /type/i,
      },
      {
        yaml: 'fields:\n  items:\n    type: list',
        line: 3,
        message: /requires "of"/,
      },
      {
        yaml: 'fields:\n  billing:\n    type: object',
        line: 3,
        message: /requires "fields"/,
      },
      {
        yaml: 'fields:\n  items:\n    type: list\n    of: {}\n    fields: {}',
        line: 6,
        message: /"of", not "fields"/,
      },
      {
        yaml: 'fields:\n  amount: { type: number, default: nope }',
        line: 3,
        message: /Default value/,
      },
      {
        yaml: 'fields:\n  title: { type: string, required: true, default: "" }',
        line: 3,
        message: /Default value/,
      },
      {
        yaml: 'fields:\n  recipient: string\n  recipient.name: string',
        line: 4,
        message: /both a field and a parent|more than once/,
      },
      {
        yaml: 'fields:\n  recipient.name: string\n  recipient: string',
        line: 4,
        message: /declared more than once/,
      },
      {
        yaml: 'other:\n  title: string',
        line: 2,
        message: /Unknown property "other"/,
      },
      {
        yaml: 'fields:\n  recipient..name: string',
        line: 3,
        message: /Field name/,
      },
    ]

    for (const { yaml, line, message } of cases) {
      const result = parseLayoutFields(layout(yaml))
      expect(result.declaration).toEqual({ fields: {}, profile: {} })
      expect(result.diagnostics.length, yaml).toBeGreaterThan(0)
      expect(result.diagnostics[0], yaml).toMatchObject({
        severity: 'error',
        code: INVALID_LAYOUT_FIELDS_CODE,
        source: 'layout',
        location: { line },
      })
      expect(result.diagnostics[0]?.message, yaml).toMatch(message)
    }
  })

  it('reports profile declaration problems too', () => {
    const result = parseLayoutFields(layout('profile:\n  name: { type: nope }'))
    expect(result.declaration).toEqual({ fields: {}, profile: {} })
    expect(result.diagnostics[0]).toMatchObject({
      severity: 'error',
      code: INVALID_LAYOUT_FIELDS_CODE,
      source: 'layout',
      location: { line: 3 },
    })
  })

  it('accepts CRLF line endings', () => {
    const source = layout('fields:\n  title: { type: string, required: true }')
    const parsed = parseLayoutFields(source.replace(/\n/g, '\r\n'))
    expect(parsed.diagnostics).toEqual([])
    expect(parsed.declaration.fields.title).toEqual({ type: 'string', required: true })
  })
})

describe('isValidIsoDate', () => {
  it('accepts valid calendar dates including leap days', () => {
    for (const date of ['2026-12-21', '2024-02-29', '2000-02-29', '1999-12-31']) {
      expect(isValidIsoDate(date), date).toBe(true)
    }
  })

  it('rejects malformed and impossible dates', () => {
    for (const date of [
      '2026-2-1',
      '21.12.2026',
      '2026-13-01',
      '2026-00-10',
      '2026-01-00',
      '2026-04-31',
      '2026-02-30',
      '2026-02-29',
      '1900-02-29',
      '2026-12-21T00:00:00Z',
      '',
      'tomorrow',
    ]) {
      expect(isValidIsoDate(date), date).toBe(false)
    }
  })
})

describe('validateAgainstLayout', () => {
  const invoiceDeclaration = declarationOf(`fields:
  recipient.name: { type: string, required: true }
  items:
    type: list
    required: true
    of:
      description: { type: string, required: true }
      quantity: { type: number, required: true }
      unit_price: { type: number, required: true }
  total: { type: number, required: true }
profile:
  name: { type: string, required: true }`)

  const validData = {
    recipient: { name: 'Stadt Wien' },
    items: [{ description: 'Site plan', quantity: 2, unit_price: 350 }],
    total: 840,
  }
  const validProfile = { name: 'Daugt' }

  it('returns no diagnostics for valid document and profile data', () => {
    expect(validateAgainstLayout(invoiceDeclaration, validData, validProfile)).toEqual([])
  })

  it('reports missing required top-level, nested and list fields', () => {
    const diagnostics = validateAgainstLayout(
      invoiceDeclaration,
      { recipient: {}, items: [{ description: 'A', unit_price: 10 }, { description: 'B', unit_price: 2, quantity: 1 }] },
      validProfile,
    )
    expect(diagnostics).toMatchObject([
      {
        severity: 'error',
        code: 'missing-required-field',
        source: 'layout',
        location: { field: 'recipient.name' },
      },
      {
        severity: 'error',
        code: 'missing-required-field',
        source: 'layout',
        location: { field: 'items.0.quantity' },
      },
      {
        severity: 'error',
        code: 'missing-required-field',
        source: 'layout',
        location: { field: 'total' },
      },
    ])
  })

  it('reports nested required fields when the parent object is absent', () => {
    const diagnostics = validateAgainstLayout(
      invoiceDeclaration,
      { items: validData.items, total: 1 },
      validProfile,
    )
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]).toMatchObject({
      code: 'missing-required-field',
      source: 'layout',
      location: { field: 'recipient.name' },
    })
  })

  it('reports every missing required field and blocks export', () => {
    const diagnostics = validateAgainstLayout(invoiceDeclaration, {}, null)
    const locations = diagnostics.map(d =>
      d.location && 'field' in d.location ? d.location.field : undefined,
    )
    expect(locations).toEqual([
      'recipient.name',
      'items',
      'total',
      'profile.name',
    ])
    for (const diagnostic of diagnostics) {
      expect(diagnostic).toMatchObject({
        severity: 'error',
        code: 'missing-required-field',
        source: 'layout',
      })
    }
    expect(canExport(diagnostics).ok).toBe(false)
  })

  it('reports wrong types and does not descend into a wrongly typed object', () => {
    const diagnostics = validateAgainstLayout(
      invoiceDeclaration,
      { recipient: 'Stadt Wien', items: validData.items, total: 1 },
      validProfile,
    )
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]).toMatchObject({
      code: 'wrong-field-type',
      source: 'layout',
      location: { field: 'recipient' },
    })
  })

  it('reports wrong types for every declared type and invalid dates', () => {
    const declaration = declarationOf(`fields:
  text: string
  long_text: text
  count: number
  due: date
  paid: boolean
  lines: { type: list, of: { label: string } }
  meta: { type: object, fields: { note: string } }`)

    const diagnostics = validateAgainstLayout(
      declaration,
      {
        text: 42,
        long_text: false,
        count: '24',
        due: '2026-02-30',
        paid: 'yes',
        lines: 'not a list',
        meta: ['not', 'an', 'object'],
      },
      null,
    )
    expect(diagnostics).toHaveLength(7)
    expect(
      diagnostics.map(d => ({
        code: d.code,
        field: d.location && 'field' in d.location ? d.location.field : undefined,
      })),
    ).toEqual([
      { code: 'wrong-field-type', field: 'text' },
      { code: 'wrong-field-type', field: 'long_text' },
      { code: 'wrong-field-type', field: 'count' },
      { code: 'wrong-field-type', field: 'due' },
      { code: 'wrong-field-type', field: 'paid' },
      { code: 'wrong-field-type', field: 'lines' },
      { code: 'wrong-field-type', field: 'meta' },
    ])
    expect(diagnostics.find(d => d.location && 'field' in d.location && d.location.field === 'due')?.message).toMatch(
      /ISO date/,
    )
  })

  it('checks every list item, including non-object items', () => {
    const diagnostics = validateAgainstLayout(
      invoiceDeclaration,
      {
        recipient: { name: 'A' },
        items: [
          { description: 'ok', quantity: 1, unit_price: 2 },
          { description: 'second', quantity: 1, unit_price: '3' },
          'oops',
        ],
        total: 1,
      },
      validProfile,
    )
    expect(
      diagnostics.map(d => ({
        code: d.code,
        field: d.location && 'field' in d.location ? d.location.field : undefined,
      })),
    ).toEqual([
      { code: 'wrong-field-type', field: 'items.1.unit_price' },
      { code: 'wrong-field-type', field: 'items.2' },
    ])
  })

  it('allows an optional list to be absent or empty', () => {
    const declaration = declarationOf(`fields:
  items:
    type: list
    of:
      description: { type: string, required: true }`)

    expect(validateAgainstLayout(declaration, {}, null)).toEqual([])
    expect(validateAgainstLayout(declaration, { items: [] }, null)).toEqual([])
  })

  it('handles explicit required and optional objects', () => {
    const declaration = declarationOf(`fields:
  billing:
    type: object
    required: true
    fields:
      address: { type: string, required: true }
  shipping:
    type: object
    fields:
      city: { type: string, required: true }`)

    const missingBilling = validateAgainstLayout(declaration, {}, null)
    expect(
      missingBilling.map(d => ({
        code: d.code,
        field: d.location && 'field' in d.location ? d.location.field : undefined,
      })),
    ).toEqual([
      { code: 'missing-required-field', field: 'billing' },
      { code: 'missing-required-field', field: 'shipping.city' },
    ])

    const emptyBilling = validateAgainstLayout(declaration, { billing: {} }, null)
    expect(
      emptyBilling.map(d => (d.location && 'field' in d.location ? d.location.field : undefined)),
    ).toEqual(['billing.address', 'shipping.city'])

    const wrongBilling = validateAgainstLayout(declaration, { billing: [] }, null)
    expect(wrongBilling[0]).toMatchObject({
      code: 'wrong-field-type',
      location: { field: 'billing' },
    })
  })

  it('validates profile fields with profile.* locations', () => {
    const declaration = declarationOf(`fields:
  title: string
profile:
  name: { type: string, required: true }
  address.street: { type: string, required: true }
  email: { type: string }`)

    const missing = validateAgainstLayout(declaration, {}, null)
    expect(
      missing.map(d => ({
        code: d.code,
        field: d.location && 'field' in d.location ? d.location.field : undefined,
      })),
    ).toEqual([
      { code: 'missing-required-field', field: 'profile.name' },
      { code: 'missing-required-field', field: 'profile.address.street' },
    ])

    const wrong = validateAgainstLayout(declaration, {}, {
      name: 42,
      address: { street: 'Main Street 1' },
      email: false,
    })
    expect(
      wrong.map(d => ({
        code: d.code,
        field: d.location && 'field' in d.location ? d.location.field : undefined,
      })),
    ).toEqual([
      { code: 'wrong-field-type', field: 'profile.name' },
      { code: 'wrong-field-type', field: 'profile.email' },
    ])

    expect(
      validateAgainstLayout(declaration, {}, {
        name: 'Daugt',
        address: { street: 'Main Street 1' },
        email: 'hello@example.com',
      }),
    ).toEqual([])
  })

  it('treats blank strings as missing for required fields', () => {
    const declaration = declarationOf(`fields:
  title: { type: string, required: true }
  subtitle: { type: string }`)

    const diagnostics = validateAgainstLayout(declaration, { title: '   ', subtitle: '' }, null)
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]).toMatchObject({
      code: 'missing-required-field',
      location: { field: 'title' },
    })
  })

  it('accepts a missing required field when a default exists', () => {
    const declaration = declarationOf(`fields:
  title: { type: string, required: true, default: Untitled }
  tax_rate: { type: number, default: 20 }
  items: { type: list, required: true, default: [], of: { label: string } }
  note: { type: text }`)

    expect(declaration.fields.title?.default).toBe('Untitled')
    expect(validateAgainstLayout(declaration, {}, null)).toEqual([])
    expect(validateAgainstLayout(declaration, { title: 'Offer' }, null)).toEqual([])

    // A present value is still type-checked even when a default exists.
    const wrong = validateAgainstLayout(declaration, { tax_rate: '20' }, null)
    expect(wrong).toHaveLength(1)
    expect(wrong[0]).toMatchObject({
      code: 'wrong-field-type',
      location: { field: 'tax_rate' },
    })
  })

  it('validates defaults against the declared type while parsing', () => {
    const listDefault = parseLayoutFields(
      layout(`fields:
  items:
    type: list
    default:
      - quantity: 1
    of:
      quantity: { type: number, required: true }`),
    )
    expect(listDefault.diagnostics).toEqual([])
    expect(listDefault.declaration.fields.items?.default).toEqual([{ quantity: 1 }])

    const badDefault = parseLayoutFields(
      layout(`fields:
  items:
    type: list
    default:
      - quantity: nope
    of:
      quantity: { type: number, required: true }`),
    )
    expect(badDefault.diagnostics.length).toBeGreaterThan(0)
    expect(badDefault.diagnostics[0]).toMatchObject({
      code: INVALID_LAYOUT_FIELDS_CODE,
      location: { line: expect.any(Number) },
    })
  })

  it('skips failed formula strings (the formula module reports them)', () => {
    const declaration = declarationOf(`fields:
  items:
    type: list
    required: true
    of:
      quantity: { type: number, required: true }
      unit_price: { type: number, required: true }
  total: { type: number, required: true }`)

    const raw = {
      items: [{ quantity: '=1 +', unit_price: 10 }],
      total: '=unknown + 1',
    }
    expect(validateAgainstLayout(declaration, raw, null)).toEqual([])
  })

  it('validates computed formula values, so a layout can require total', () => {
    const declaration = declarationOf(`fields:
  items:
    type: list
    required: true
    of:
      description: { type: string, required: true }
      quantity: { type: number, required: true }
      unit_price: { type: number, required: true }
  subtotal: { type: number, required: true }
  tax: { type: number, required: true }
  total: { type: number, required: true }`)

    const computed = computeFormulas({
      items: [
        { description: 'Website redesign', quantity: 24, unit_price: 150 },
      ],
      subtotal: '=sum(items, quantity * unit_price)',
      tax: '=round(subtotal * 20 / 100, 2)',
      total: '=subtotal + tax',
    })
    expect(computed.diagnostics).toEqual([])
    expect(computed.data.total).toBe(4320)
    expect(validateAgainstLayout(declaration, computed.data, null)).toEqual([])

    // A broken formula stays a string starting with `=`. The formula module
    // reports the syntax error; layout validation skips the value.
    const broken = computeFormulas({
      items: [
        { description: 'Website redesign', quantity: 24, unit_price: 150 },
      ],
      subtotal: '=sum(items, quantity * unit_price)',
      tax: '=round(subtotal * 20 / 100, 2)',
      total: '=subtotal +',
    })
    expect(broken.diagnostics.length).toBeGreaterThan(0)
    expect(broken.data.total).toBe('=subtotal +')
    expect(validateAgainstLayout(declaration, broken.data, null)).toEqual([])
  })

  it('reports a computed wrong type when formulas produce a value of another type', () => {
    const declaration = declarationOf('fields:\n  total: { type: string, required: true }')
    const computed = computeFormulas({ total: '=1 + 2' })
    expect(computed.diagnostics).toEqual([])
    expect(validateAgainstLayout(declaration, computed.data, null)).toMatchObject([
      {
        code: 'wrong-field-type',
        location: { field: 'total' },
      },
    ])
  })
})
