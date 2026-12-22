import { describe, expect, it } from 'vitest'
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

  it('is under 2,500 words', () => {
    const words = formatGuide.trim().split(/\s+/).length
    expect(words).toBeLessThan(2500)
  })
})
