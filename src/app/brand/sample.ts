import { chain, parseLayoutFields, type Awaitable } from '../../core-wasm'

export interface SampleLetterOptions {
  /** Profile id selected in the sample's frontmatter. */
  profile?: string | null
  /** Theme id selected in the sample's frontmatter. */
  theme?: string | null
  /** Layout id selected in the sample's frontmatter. */
  layout?: string | null
  /** Document language (BCP 47) selected in the sample's frontmatter. */
  locale?: string | null
}

export const SAMPLE_LETTER_PATH = 'brand-sample.md'

/** Match the draft's declared fields, even when the layout copy has a custom name. */
export function layoutSampleSource(options: SampleLetterOptions, draft: string): Awaitable<string> {
  return chain(parseLayoutFields(draft), ({ declaration }) => {
  const { fields } = declaration
  if (fields.subject) return sampleLetterSource(options)
  const invoice = Boolean(fields.payment_terms || (fields.items && fields.number))
  const title = invoice ? 'Invoice' : fields.items ? 'Design proposal' : fields.term_months || fields['counterparty.name'] ? 'Service agreement' : 'Project overview'
  const body = invoice ? 'Design services for the Orchard spring collection.'
    : fields.items ? '## Scope\n\nWe will develop a visual identity and a print-ready stationery set.\n\n## Fees\n\nThe project fee is €1,200 including tax.'
      : title === 'Service agreement' ? '## Services\n\nThe studio will supply print-ready artwork for the spring collection.\n\n## Term\n\nThis agreement runs for six months.'
        : '# Project overview\n\nThe Orchard spring collection opens in April.\n\n## Deliverables\n\n- Visual identity\n- Printed stationery'
  return [
    '---', `title: ${title}`, 'date: 2026-03-12',
    options.profile && `profile: ${JSON.stringify(options.profile)}`,
    options.theme && `theme: ${JSON.stringify(options.theme)}`,
    options.layout && `layout: ${JSON.stringify(options.layout)}`,
    'recipient: { name: "Orchard & Co.", address: "1 Orchard Lane, Bristol" }',
    'counterparty: { name: "Orchard & Co.", address: "1 Orchard Lane, Bristol" }',
    'term_months: 6',
    'number: "2026-042"',
    'currency: EUR',
    'items:',
    '  - { description: Visual identity, quantity: 1, unit_price: 800, amount: 800 }',
    '  - { description: Stationery, quantity: 2, unit_price: 100, amount: 200 }',
    'subtotal: 1000', 'tax_rate: 20', 'tax: 200', 'total: 1200',
    'payment_terms: Payment due within 14 days.',
    '---', body,
  ].filter(Boolean).join('\n')
  })
}

/** Builds the sample document source with YAML-safe quoted settings. */
export function sampleLetterSource(options: SampleLetterOptions = {}): string {
  const frontmatter = [
    'title: Sample letter',
    'date: 2026-12-21',
    'recipient:',
    '  name: Orchard & Co.',
    '  address: "1 Orchard Lane\\nBristol BS1 2AB"',
    'subject: A short sample letter',
  ]
  if (options.profile) frontmatter.push(`profile: ${JSON.stringify(options.profile)}`)
  if (options.theme) frontmatter.push(`theme: ${JSON.stringify(options.theme)}`)
  if (options.layout) frontmatter.push(`layout: ${JSON.stringify(options.layout)}`)
  if (options.locale) frontmatter.push(`locale: ${JSON.stringify(options.locale)}`)
  return [
    '---',
    ...frontmatter,
    '---',
    '',
    'Dear Ms Berger,',
    '',
    'Thank you for the conversation last week. This is a sample letter so you can see how your letterhead looks on paper: the type, the colours and the margins.',
    '',
    'Kind regards,',
    '',
    'Sam Novak',
    '',
  ].join('\n')
}

/** Picks the workspace default when set, otherwise the fallback. */
export function workspaceDefault(value: string | undefined, fallback: string): string {
  return value && value.trim() !== '' ? value : fallback
}
