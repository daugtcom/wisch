import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createTypstCompiler, loadFonts } from '@myriaddreamin/typst.ts'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { computeFormulas } from '../../formulas'
import { BUILTIN_THEME_DEFINITIONS, type BuiltinThemeId } from '../../theme/builtin'
import { themeToTypst, typstString } from '../../theme/typst'
import type { LayoutDeclaration } from '../index'
import { BUILTIN_LAYOUT_IDS, BUILTIN_LAYOUTS, type BuiltinLayoutId } from './index'
import { parseLayoutFields, validateAgainstLayout } from '../fields'

const require = createRequire(import.meta.url)
const wasm = readFileSync(
  require.resolve('@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm'),
)
const fontFiles = [
  'AtkinsonHyperlegible-Regular.ttf',
  'Literata-Regular.ttf',
  'Literata-Bold.ttf',
  'Manrope-Regular.ttf',
  'Manrope-Bold.ttf',
]

const compiler = createTypstCompiler()

beforeAll(async () => {
  const fonts = fontFiles.map(name => new Uint8Array(readFileSync(`src/render/fonts/${name}`)))
  await compiler.init({ getModule: () => wasm, beforeBuild: [loadFonts(fonts, { assets: false })] })
})

/* -------------------------------------------------------------------------- */
/* Reference implementation of the README dictionary convention               */
/* -------------------------------------------------------------------------- */

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function isOmitted(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    (typeof value === 'string' && value.trim() === '')
  )
}

function toTypstValue(value: unknown): string {
  if (typeof value === 'string') return typstString(value)
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '0'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (Array.isArray(value)) {
    if (value.length === 0) return '()'
    return `(${value.map(toTypstValue).join(', ')},)`
  }
  if (isPlainObject(value)) {
    const entries = Object.entries(value).filter(([, child]) => !isOmitted(child))
    if (entries.length === 0) return '(:)'
    const body = entries.map(([key, child]) => `${typstString(key)}: ${toTypstValue(child)}`)
    return `(${body.join(', ')},)`
  }
  return 'none'
}

function toTypstData(name: 'doc' | 'profile', data: Record<string, unknown>): string {
  return `#let ${name} = ${toTypstValue(data)}\n`
}

/* -------------------------------------------------------------------------- */
/* Compile helper                                                              */
/* -------------------------------------------------------------------------- */

const SAMPLE_BODY = [
  '= Sample heading',
  '',
  'A paragraph with *emphasis* and a second sentence.',
  '',
  '== Details',
  '',
  '- First point',
  '- Second point',
  '',
].join('\n')

async function compileDocument(
  layoutId: BuiltinLayoutId,
  themeId: BuiltinThemeId,
  doc: Record<string, unknown>,
  profile: Record<string, unknown>,
  body = SAMPLE_BODY,
): Promise<string> {
  compiler.resetShadow()
  const main = [
    themeToTypst(BUILTIN_THEME_DEFINITIONS[themeId]),
    toTypstData('doc', doc),
    toTypstData('profile', profile),
    BUILTIN_LAYOUTS[layoutId].source,
  ].join('')
  compiler.addSource('/main.typ', main)
  compiler.addSource('/body.typ', body)
  const { result, diagnostics } = await compiler.runWithWorld(
    { mainFilePath: '/main.typ' },
    world => world.pdf({ diagnostics: 'unix' }),
  )
  expect(diagnostics ?? []).toEqual([])
  expect(result).toBeTruthy()

  const loadingTask = getDocument({ data: result!, useSystemFonts: false })
  const pdf = await loadingTask.promise
  const pages: string[] = []
  for (let number = 1; number <= pdf.numPages; number++) {
    const page = await pdf.getPage(number)
    const content = await page.getTextContent()
    pages.push(
      content.items
        .map(item => ('str' in item ? item.str : ''))
        .join(' '),
    )
  }
  await loadingTask.destroy()
  return pages.join(' ').replace(/\s+/g, ' ')
}

/* -------------------------------------------------------------------------- */
/* Fixtures from the format guide and spec examples                            */
/* -------------------------------------------------------------------------- */

const profile = {
  name: 'Daugt',
  address: 'Hauptstraße 1\n1010 Wien',
}

function computed(fields: Record<string, unknown>): Record<string, unknown> {
  const result = computeFormulas(fields)
  expect(result.diagnostics).toEqual([])
  return result.data
}

const letterDoc = {
  title: 'Letter to Alex Carter',
  date: '2026-12-21',
  recipient: { name: 'Alex Carter', address: '12 Harbour Road\nBristol BS1 4AA' },
}

const proposalDoc = computed({
  title: 'Website redesign proposal',
  date: '2026-12-21',
  currency: 'EUR',
  recipient: { name: 'Alex Carter' },
  items: [
    { description: 'Discovery workshop', quantity: 1, unit_price: 900 },
    { description: 'Design and build', quantity: 24, unit_price: 150 },
  ],
  tax_rate: 20,
  subtotal: '=sum(items, quantity * unit_price)',
  tax: '=round(subtotal * tax_rate / 100, 2)',
  total: '=subtotal + tax',
})

const agreementDoc = {
  title: 'Mutual NDA',
  date: '2026-12-21',
  counterparty: { name: 'Alex Carter', address: '12 Harbour Road, Bristol' },
  term_months: 24,
}

const invoiceDoc = computed({
  title: 'Invoice 2026-041',
  date: '2026-12-21',
  currency: 'EUR',
  locale: 'de-AT',
  recipient: { name: 'Stadt Wien', address: 'Rathaus, 1010 Wien' },
  items: [
    { description: 'Tender response', quantity: 1, unit_price: 2400 },
    { description: 'Site plan', quantity: 2, unit_price: 350 },
  ],
  tax_rate: 20,
  subtotal: '=sum(items, quantity * unit_price)',
  tax: '=round(subtotal * tax_rate / 100, 2)',
  total: '=subtotal + tax',
  payment_terms: 'Payable within 30 days.',
})

/* -------------------------------------------------------------------------- */
/* Declarations                                                                */
/* -------------------------------------------------------------------------- */

function topLevelPaths(declaration: LayoutDeclaration): string[] {
  return Object.keys(declaration.fields).map(key => {
    const field = declaration.fields[key]
    return field.type === 'object' ? `${key}.*` : key
  })
}

function profilePaths(declaration: LayoutDeclaration): string[] {
  return Object.keys(declaration.profile).map(key => {
    const field = declaration.profile[key]
    return field.type === 'object' ? `${key}.*` : key
  })
}

describe('built-in layout declarations', () => {
  it('ships the five built-in layouts in order', () => {
    expect(BUILTIN_LAYOUT_IDS).toEqual(['plain', 'letter', 'proposal', 'agreement', 'invoice'])
    expect(Object.keys(BUILTIN_LAYOUTS)).toEqual([...BUILTIN_LAYOUT_IDS])
  })

  it('parses every declaration without diagnostics', () => {
    for (const id of BUILTIN_LAYOUT_IDS) {
      const parsed = parseLayoutFields(BUILTIN_LAYOUTS[id].source)
      expect(parsed.diagnostics, id).toEqual([])
      expect(BUILTIN_LAYOUTS[id].declaration, id).toEqual(parsed.declaration)
    }
  })

  it('declares the documented fields', () => {
    expect(topLevelPaths(BUILTIN_LAYOUTS.plain.declaration)).toEqual([])
    expect(profilePaths(BUILTIN_LAYOUTS.plain.declaration)).toEqual([])

    expect(topLevelPaths(BUILTIN_LAYOUTS.letter.declaration)).toEqual([
      'recipient.*',
      'date',
      'subject',
    ])
    expect(profilePaths(BUILTIN_LAYOUTS.letter.declaration)).toEqual(['name', 'address'])

    expect(topLevelPaths(BUILTIN_LAYOUTS.proposal.declaration)).toEqual([
      'title',
      'date',
      'recipient.*',
      'currency',
      'items',
      'tax_rate',
      'subtotal',
      'tax',
      'total',
    ])
    expect(profilePaths(BUILTIN_LAYOUTS.proposal.declaration)).toEqual(['name', 'address'])

    expect(topLevelPaths(BUILTIN_LAYOUTS.agreement.declaration)).toEqual([
      'title',
      'date',
      'counterparty.*',
      'term_months',
    ])
    expect(profilePaths(BUILTIN_LAYOUTS.agreement.declaration)).toEqual(['name', 'address'])

    expect(topLevelPaths(BUILTIN_LAYOUTS.invoice.declaration)).toEqual([
      'title',
      'number',
      'date',
      'recipient.*',
      'currency',
      'items',
      'tax_rate',
      'subtotal',
      'tax',
      'total',
      'payment_terms',
    ])
    expect(profilePaths(BUILTIN_LAYOUTS.invoice.declaration)).toEqual(['name', 'address'])
  })

  it('declares shared field names and list item shapes consistently', () => {
    for (const id of ['letter', 'proposal', 'invoice'] as const) {
      const fields = BUILTIN_LAYOUTS[id].declaration.fields
      expect(fields.recipient?.type, id).toBe('object')
      expect(fields.recipient?.fields?.name?.type, id).toBe('string')
      expect(fields.recipient?.fields?.address?.type, id).toBe('text')
      expect(fields.date?.type, id).toBe('date')
    }
    for (const id of ['proposal', 'agreement', 'invoice'] as const) {
      expect(BUILTIN_LAYOUTS[id].declaration.fields.title?.type, id).toBe('string')
    }
    for (const id of ['proposal', 'invoice'] as const) {
      const items = BUILTIN_LAYOUTS[id].declaration.fields.items
      expect(items?.type, id).toBe('list')
      expect(items?.of?.description, id).toMatchObject({ type: 'string', required: true })
      expect(items?.of?.quantity, id).toMatchObject({ type: 'number', required: true })
      expect(items?.of?.unit_price, id).toMatchObject({ type: 'number', required: true })
      expect(items?.of?.amount, id).toMatchObject({ type: 'number', required: false })
    }
  })

  it('validates the format guide examples without diagnostics', () => {
    expect(
      validateAgainstLayout(BUILTIN_LAYOUTS.letter.declaration, letterDoc, profile),
    ).toEqual([])
    expect(
      validateAgainstLayout(BUILTIN_LAYOUTS.proposal.declaration, proposalDoc, profile),
    ).toEqual([])
    expect(
      validateAgainstLayout(BUILTIN_LAYOUTS.agreement.declaration, agreementDoc, profile),
    ).toEqual([])
    expect(
      validateAgainstLayout(BUILTIN_LAYOUTS.invoice.declaration, invoiceDoc, profile),
    ).toEqual([])
    expect(validateAgainstLayout(BUILTIN_LAYOUTS.plain.declaration, {}, null)).toEqual([])
  })

  it('requires the invoice totals and recipient so formulas drive the invoice', () => {
    const diagnostics = validateAgainstLayout(
      BUILTIN_LAYOUTS.invoice.declaration,
      { items: [{ description: 'Work', quantity: 1, unit_price: 10 }] },
      {},
    )
    const fields = diagnostics.map(diagnostic =>
      diagnostic.location && 'field' in diagnostic.location ? diagnostic.location.field : '',
    )
    expect(fields).toEqual([
      'recipient.name',
      'subtotal',
      'total',
      'profile.name',
    ])
  })
})

/* -------------------------------------------------------------------------- */
/* Rendering with the real Typst compiler                                      */
/* -------------------------------------------------------------------------- */

describe('built-in layouts through the Typst compiler', () => {
  it('plain prints the body with theme defaults', async () => {
    const text = await compileDocument('plain', 'classic', {}, {})
    expect(text).toContain('Sample heading')
    expect(text).toContain('A paragraph with emphasis and a second sentence.')
  })

  it('letter renders the letterhead, date, recipient block and body', async () => {
    const text = await compileDocument('letter', 'classic', letterDoc, profile)
    expect(text).toContain('Daugt')
    expect(text).toContain('Hauptstraße 1')
    expect(text).toContain('1010 Wien')
    expect(text).toContain('2026-12-21')
    expect(text).toContain('TO')
    expect(text).toContain('Alex Carter')
    expect(text).toContain('12 Harbour Road')
    expect(text).toContain('Bristol BS1 4AA')
    expect(text).toContain('Sample heading')
  })

  it('proposal renders the title block, recipient and signature', async () => {
    const text = await compileDocument('proposal', 'modern', proposalDoc, profile)
    expect(text).toContain('Website redesign proposal')
    expect(text).toContain('PREPARED FOR')
    expect(text).toContain('Alex Carter')
    expect(text).toContain('2026-12-21')
    expect(text).toContain('Sample heading')
    expect(text).toContain('Signature')
    expect(text).toContain('Daugt')
  })

  it('agreement centers the title, numbers headings and prints signatures', async () => {
    const text = await compileDocument('agreement', 'classic', agreementDoc, profile)
    expect(text).toContain('Mutual NDA')
    expect(text).toContain('BETWEEN')
    expect(text).toContain('AND')
    expect(text).toContain('Alex Carter')
    expect(text).toContain('Term: 24 months')
    expect(text).toMatch(/1\.\s*Sample heading/)
    expect(text).toMatch(/1\.1\.\s*Details/)
    expect(text.match(/SIGNATURE/g)).toHaveLength(2)
    expect(text).toContain('Hauptstraße 1')
  })

  it('invoice renders sender, recipient, items, formula totals and payment terms', async () => {
    const text = await compileDocument('invoice', 'classic', invoiceDoc, profile)
    expect(text).toContain('Invoice 2026-041')
    expect(text).toContain('Stadt Wien')
    expect(text).toContain('Rathaus, 1010 Wien')
    expect(text).toContain('BILL TO')
    expect(text).toContain('Description')
    expect(text).toContain('Quantity')
    expect(text).toContain('Unit price')
    expect(text).not.toContain('Amount')
    expect(text).toContain('Tender response')
    expect(text).toContain('Site plan')
    expect(text).toContain('2.400,00 EUR')
    expect(text).toContain('Subtotal')
    expect(text).toContain('3.100,00 EUR')
    expect(text).toContain('Tax (20%)')
    expect(text).toContain('620,00 EUR')
    expect(text).toContain('Total')
    expect(text).toContain('3.720,00 EUR')
    expect(text).toContain('PAYMENT TERMS')
    expect(text).toContain('Payable within 30 days.')
  })

  it('invoice shows the number, an Amount column when items carry amounts, and English money format', async () => {
    const doc = computed({
      number: '2026-042',
      number_style: 'ignored',
      date: '2026-12-21',
      currency: 'EUR',
      locale: 'en-GB',
      recipient: { name: 'Alex Carter' },
      items: [
        { description: 'Design', quantity: 24, unit_price: 150, amount: 3600 },
      ],
      subtotal: '=sum(items, quantity * unit_price)',
      tax: 0,
      total: '=subtotal + tax',
    })
    const text = await compileDocument('invoice', 'modern', doc, profile)
    expect(text).toContain('Invoice')
    expect(text).toContain('No. 2026-042')
    expect(text).toContain('Amount')
    expect(text).toContain('3,600.00 EUR')
    expect(text).toContain('Tax')
    expect(text).toContain('Subtotal')
    expect(text).toContain('Total')
  })

  it('renders every layout with every built-in theme', async () => {
    const docs: Record<BuiltinLayoutId, Record<string, unknown>> = {
      plain: {},
      letter: letterDoc,
      proposal: proposalDoc,
      agreement: agreementDoc,
      invoice: invoiceDoc,
    }
    for (const themeId of ['classic', 'modern', 'compact'] as const) {
      for (const layoutId of BUILTIN_LAYOUT_IDS) {
        const text = await compileDocument(layoutId, themeId, docs[layoutId], profile)
        expect(text.length, `${layoutId}/${themeId}`).toBeGreaterThan(0)
      }
    }
  }, 120_000)

  it('tolerates missing optional data and empty dictionaries', async () => {
    for (const layoutId of BUILTIN_LAYOUT_IDS) {
      const text = await compileDocument(layoutId, 'classic', {}, {})
      expect(text.length, layoutId).toBeGreaterThan(0)
    }
  }, 60_000)

  it('escapes frontmatter strings through the dictionary convention', async () => {
    const doc = {
      title: 'Offer "Q4" \\ #panic(1)',
      date: '2026-12-21',
      recipient: { name: 'Stadt Wien *Star*' },
    }
    const text = await compileDocument('proposal', 'classic', doc, profile)
    expect(text).toContain('Offer "Q4" \\ #panic(1)')
    expect(text).toContain('Stadt Wien *Star*')
  })
})
