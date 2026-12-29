import { describe, expect, it } from 'vitest'
import { currentCore } from '../../core-wasm'
import { frontmatterBodyOffset, placeholderMarks, scanLiquid } from './liquid'

describe('frontmatterBodyOffset', () => {
  it('matches the core frontmatter region for every shape', async () => {
    const sources = [
      '',
      '# no frontmatter',
      '---\ntitle: T\n---\nBody\n',
      '---\ntitle: T\n---',
      '---\ntitle: T\n---\n',
      '---\n---\nBody',
      '\uFEFF---\ntitle: T\n---\nBody\n',
      '\uFEFF---\r\ntitle: T\r\n---\r\nBody\r\n',
      '  ---\ntitle: T\n  ---\nBody\n',
      '---\ntitle: |\n  ---\n  literal\n---\nBody\n',
      '---\ntitle: T\n',
      '---\n§\n---\n🦊',
      ' ---\ntitle: T\n---\nnot closed by a less indented fence\n',
    ]
    for (const source of sources) {
      const region = await currentCore().frontmatterRegion(source)
      expect(frontmatterBodyOffset(source), JSON.stringify(source)).toBe(region.bodyOffset)
    }
  })

  it('scans Liquid placeholders only after the frontmatter block', () => {
    const source = '---\nnote: "{{ not-a-placeholder }}"\n---\nDear {{ recipient.name }},\n'
    expect(scanLiquid(source).filter(token => token.kind === 'output')).toEqual([
      expect.objectContaining({ content: 'recipient.name', line: 4 }),
    ])
    expect(placeholderMarks(source, 1, [])).toEqual([])
  })
})
