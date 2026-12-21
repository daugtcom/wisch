/** The short English sample letter the Brand area renders live. */

export interface SampleLetterOptions {
  /** Profile id selected in the sample's frontmatter. */
  profile?: string | null
  /** Theme id selected in the sample's frontmatter. */
  theme?: string | null
  /** Layout id selected in the sample's frontmatter. */
  layout?: string | null
}

export const SAMPLE_LETTER_PATH = 'brand-sample.md'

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
