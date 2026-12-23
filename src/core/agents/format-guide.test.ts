import { describe, expect, it } from 'vitest'
import { parseLayoutFields } from '../layouts'
import { formatGuide } from './format-guide'

describe('format guide', () => {
  it('covers every reserved frontmatter field', () => {
    for (const field of ['profile', 'theme', 'layout', 'locale', 'title', 'date', 'template']) {
      expect(formatGuide).toContain(field)
    }
  })

  it('covers directives, filters, formulas, references and layouts', () => {
    for (const text of [
      '::pagebreak',
      ':::signatures',
      '::signature{',
      'money',
      '{{ currentDate | date }}',
      'date',
      'number',
      '\\=',
      '{#',
      'plain',
      'letter',
      'proposal',
      'agreement',
      'invoice',
    ]) {
      expect(formatGuide).toContain(text)
    }
  })

  it('shows a valid layout declaration for document, list item and profile fields', () => {
    const example = formatGuide.match(/```typst\n([\s\S]*?)\n```/)?.[1] ?? ''
    expect(example).toContain('// fields:')
    expect(example).toContain('of:')
    expect(example).toContain('// profile:')
    const { declaration, diagnostics } = parseLayoutFields(example)
    expect(diagnostics).toEqual([])
    expect(declaration).toMatchObject({
      fields: { items: { type: 'list', of: { quantity: { type: 'number' } } } },
      profile: { name: { required: true } },
    })
  })

  it('is under 2,500 words', () => {
    const words = formatGuide.trim().split(/\s+/).length
    expect(words).toBeLessThan(2500)
  })
})
