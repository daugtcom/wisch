import { describe, it, expect } from 'vitest'
import { documentLabel } from './index'

describe('documentLabel', () => {
  it('falls back to filename without .md when no title or heading', () => {
    expect(documentLabel('', 'hello.md')).toBe('hello')
    expect(documentLabel('', 'Wisch.md')).toBe('Wisch')
    expect(documentLabel('', 'file.txt')).toBe('file.txt')
  })

  it('uses title from frontmatter as label', () => {
    expect(documentLabel('---\ntitle: My Doc\n---\n# other', 'title.md')).toBe('My Doc')
  })

  it('uses first heading as label when title absent', () => {
    expect(documentLabel('# My Heading\n\nSome text', 'heading.md')).toBe('My Heading')
  })

  it('uses filename when source has no title or heading', () => {
    expect(documentLabel('Just plain text', 'plain.md')).toBe('plain')
  })
})