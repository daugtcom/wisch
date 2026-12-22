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
  'Inter-Regular.ttf',
  'Inter-Bold.ttf',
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

  it('proposal renders the title block, recipient and a signature line for the profile', async () => {
    const text = await compileDocument('proposal', 'modern', proposalDoc, profile)
    expect(text).toContain('Website redesign proposal')
    expect(text).toContain('PREPARED FOR')
    expect(text).toContain('Alex Carter')
    expect(text).toContain('2026-12-21')
    expect(text).toContain('Sample heading')
    expect(text).toMatch(/Second point Daugt$/)
    expect(text).not.toContain('Hauptstraße 1')
  })

  it('leaves signing to the body when it has its own :::signatures block', async () => {
    const body = [
      '#let wisch-signatures(signers) = grid(columns: signers.len(), ..signers.map(s => s.name))',
      'Body text.',
      '',
      '#wisch-signatures(((name: "Sam Novak"), (name: "Alex Carter")))',
    ].join('\n')
    const proposal = await compileDocument('proposal', 'classic', proposalDoc, profile, body)
    expect(proposal).toMatch(/Sam Novak Alex Carter$/)
    expect(proposal.match(/Daugt/g)).toBeNull()
    const agreement = await compileDocument('agreement', 'classic', agreementDoc, profile, body)
    expect(agreement).toMatch(/Sam Novak Alex Carter$/)
    expect(agreement.match(/Daugt/g)).toHaveLength(1)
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
    expect(text).toMatch(/Second point Daugt Alex Carter$/)
    expect(text.match(/Hauptstraße 1/g)).toHaveLength(1)
  })

  it('invoice renders sender, recipient, items, formula totals and payment terms', async () => {
    const text = await compileDocument('invoice', 'classic', invoiceDoc, profile)
    expect(text).toContain('Invoice 2026-041')
    expect(text).toContain('Datum 2026-12-21')
    expect(text).toContain('Stadt Wien')
    expect(text).toContain('Rathaus, 1010 Wien')
    expect(text).toContain('RECHNUNG AN')
    expect(text).toContain('Beschreibung')
    expect(text).toContain('Menge')
    expect(text).toContain('Einzelpreis')
    expect(text).toContain('Beschreibung Menge Einzelpreis Betrag')
    expect(text).toContain('Site plan 2 350,00 EUR 700,00 EUR')
    expect(text).toContain('Tender response')
    expect(text).toContain('Site plan')
    expect(text).toContain('2.400,00 EUR')
    expect(text).toContain('Zwischensumme 3.100,00 EUR')
    expect(text).toContain('USt. (20 %) 620,00 EUR')
    expect(text).toContain('Gesamtbetrag 3.720,00 EUR')
    expect(text).toContain('ZAHLUNGSBEDINGUNGEN')
    expect(text).toContain('Payable within 30 days.')
  })

  it('invoice shows the number, item amounts and English money format', async () => {
    const doc = computed({
      number: '2026-042',
      number_style: 'ignored',
      date: '2026-12-21',
      currency: 'EUR',
      locale: 'en-GB',
      recipient: { name: 'Alex Carter' },
      items: [
        { description: 'Design', quantity: 24, unit_price: 150, amount: 3600 },
        { description: 'Hosting', quantity: 1.5, unit_price: 99.99 },
        { description: 'Discount', quantity: 1, unit_price: -1250.5 },
      ],
      subtotal: '=sum(items, quantity * unit_price)',
      tax: 0,
      total: '=subtotal + tax',
    })
    const text = await compileDocument('invoice', 'modern', doc, profile)
    expect(text).toContain('Invoice')
    expect(text).toContain('No. 2026-042')
    expect(text).toContain('Date 2026-12-21')
    expect(text).toContain('BILL TO')
    expect(text).toContain('Description Quantity Unit price Amount')
    expect(text).toContain('Design 24 150.00 EUR 3,600.00 EUR')
    expect(text).toContain('Hosting 1.5 99.99 EUR 149.99 EUR')
    expect(text).toContain('Discount 1 -1,250.50 EUR -1,250.50 EUR')
    expect(text).toContain('Subtotal 2,499.49 EUR')
    expect(text).toContain('Tax 0.00 EUR')
    expect(text).toContain('Total 2,499.49 EUR')
  })

  it('localizes the invoice labels and fallback title for de, fr, es and it', async () => {
    const base = {
      number: '7',
      currency: 'EUR',
      recipient: { name: 'Alex Carter' },
      items: [{ description: 'Design', quantity: 1.5, unit_price: 100, amount: 150 }],
      tax_rate: 7.5,
      subtotal: 150,
      tax: 11.25,
      total: 161.25,
      payment_terms: '30',
    }
    const expected = {
      'DE-ch': ['Rechnung', 'Nr. 7', 'RECHNUNG AN', 'Beschreibung Menge Einzelpreis Betrag', 'Design 1,5 100,00 EUR 150,00 EUR', 'Zwischensumme', 'USt. (7,5 %)', 'Gesamtbetrag 161,25 EUR', 'ZAHLUNGSBEDINGUNGEN'],
      'fr-FR': ['Facture', 'N° 7', 'FACTURER À', 'Description Quantité Prix unitaire Montant', 'Sous-total', 'TVA (7,5 %)', 'Total 161,25 EUR', 'CONDITIONS DE PAIEMENT'],
      'es': ['Factura', 'N.º 7', 'FACTURAR A', 'Descripción Cantidad Precio unitario Importe', 'Subtotal', 'IVA (7,5 %)', 'Total 161,25 EUR', 'CONDICIONES DE PAGO'],
      'it_IT': ['Fattura', 'N. 7', 'DESTINATARIO', 'Descrizione Quantità Prezzo unitario Importo', 'Subtotale', 'IVA (7,5%)', 'Totale 161,25 EUR', 'CONDIZIONI DI PAGAMENTO'],
      'nl-NL': ['Invoice', 'No. 7', 'BILL TO', 'Description Quantity Unit price Amount', 'Tax (7,5%)', 'Total 161,25 EUR'],
    }
    for (const [locale, labels] of Object.entries(expected)) {
      const text = await compileDocument('invoice', 'classic', { ...base, locale }, profile, '')
      for (const label of labels) expect(text, locale).toContain(label)
    }
  })

  it('localizes the letter, proposal and agreement labels', async () => {
    const letter = await compileDocument('letter', 'classic', { ...letterDoc, locale: 'de-AT' }, profile)
    expect(letter).toContain('AN Alex Carter')

    const proposal = await compileDocument('proposal', 'classic', { ...proposalDoc, locale: 'fr-FR' }, profile)
    expect(proposal).toContain('PRÉPARÉ POUR Alex Carter')
    expect(proposal).toContain('DATE 2026-12-21')
    expect(proposal).toMatch(/Second point Daugt$/)

    const agreement = await compileDocument('agreement', 'classic', { ...agreementDoc, locale: 'de-DE' }, profile)
    expect(agreement).toContain('ZWISCHEN Daugt')
    expect(agreement).toContain('UND Alex Carter')
    expect(agreement).toContain('Laufzeit: 24 Monate')
    expect(agreement).toMatch(/Second point Daugt Alex Carter$/)

    const spanish = await compileDocument('agreement', 'classic', { ...agreementDoc, locale: 'es', term_months: 1 }, profile)
    expect(spanish).toContain('ENTRE Daugt')
    expect(spanish).toContain('Duración: 1 mes')

    const italian = await compileDocument('proposal', 'classic', { ...proposalDoc, locale: 'it-IT' }, profile)
    expect(italian).toContain('PREPARATO PER Alex Carter')
    expect(italian).toContain('DATA 2026-12-21')
  })

  it('uses the singular term for one month', async () => {
    const text = await compileDocument('agreement', 'classic', { ...agreementDoc, term_months: 1 }, profile)
    expect(text).toContain('Term: 1 month')
    expect(text).not.toContain('1 months')
  })

  it('prints page numbers in the footer when a layout spans pages', async () => {
    const items = Array.from({ length: 60 }, (_, index) => ({
      description: `Line ${index + 1}`,
      quantity: 1,
      unit_price: 10,
    }))
    const doc = { number: '9', recipient: { name: 'Alex Carter' }, items, subtotal: 600, total: 600 }
    const text = await compileDocument('invoice', 'classic', doc, profile, '')
    expect(text).toContain('Invoice · No. 9 1 / 2')
    expect(text).toContain('Invoice · No. 9 2 / 2')
    expect(text.match(/Description Quantity Unit price Amount/g)).toHaveLength(2)
    const short = await compileDocument('proposal', 'classic', proposalDoc, profile)
    expect(short).not.toContain('1 / 1')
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
