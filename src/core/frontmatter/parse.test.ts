import { describe, it, expect } from 'vitest'
import { parseDocument } from './index'

describe('parseDocument', () => {
  describe('no frontmatter', () => {
    it('parses plain markdown without frontmatter', () => {
      const result = parseDocument('# Hello\n\nSome text', 'hello.md')
      expect(result.diagnostics).toEqual([])
      expect(result.data).toEqual({})
      expect(result.settings).toEqual({
        profile: null,
        theme: '',
        layout: '',
        locale: '',
        title: '',
        date: '',
        template: '',
      })
      expect(result.label).toBe('Hello')
      expect(result.body).toBe('# Hello\n\nSome text')
      expect(result.bodyStartLine).toBe(1)
      expect(result.yamlDocument).toBeNull()
    })
  })

  describe('empty frontmatter', () => {
    it('is valid with no diagnostics', () => {
      const result = parseDocument('---\n---\n# Heading', 'empty.md')
      expect(result.diagnostics).toEqual([])
      expect(result.data).toEqual({})
      expect(result.settings.title).toBe('')
      expect(result.label).toBe('Heading')
      expect(result.yamlDocument).toBeNull()
    })
  })

  describe('profile: null', () => {
    it('accepts null profile', () => {
      const result = parseDocument('---\nprofile: null\n---\n# Title', 'null-profile.md')
      expect(result.diagnostics).toEqual([])
      expect(result.settings.profile).toBeNull()
      expect(result.data.profile).toBeNull()
    })
  })

  describe('invalid locale', () => {
    it('rejects empty locale', () => {
      const result = parseDocument('---\nlocale: ""\n---\n# Title', 'empty-locale.md')
      expect(result.diagnostics.some(d => d.code === 'invalid-locale')).toBe(true)
    })
  })

  describe('invalid date', () => {
    it('rejects non-ISO date', () => {
      const result = parseDocument('---\ndate: not-a-date\n---\n# Title', 'invalid-date.md')
      expect(result.diagnostics.some(d => d.code === 'invalid-date')).toBe(true)
    })

    it('rejects out-of-range month', () => {
      const result = parseDocument('---\ndate: 2026-13-45\n---\n# Title', 'out-range-date.md')
      expect(result.diagnostics.some(d => d.code === 'invalid-date')).toBe(true)
    })
  })

  describe('malformed YAML', () => {
    it('reports error with correct line number', () => {
      const result = parseDocument('---\nkey: "unterminated\n---\n# Heading', 'malformed.md')
      expect(result.diagnostics.length).toBeGreaterThan(0)
      expect(result.diagnostics.some(d => d.code === 'malformed-yaml')).toBe(true)
    })

    it('maps the error to the file line', () => {
      const result = parseDocument('---\ntitle: a\ntitle: b\n---\nBody', 'dup.md')
      expect(result.diagnostics.find(d => d.code === 'malformed-yaml')?.line).toBe(3)
    })

    it('keeps the source when YAML is malformed', () => {
      const source = '---\ntitle: [unclosed\n---\nBody'
      const result = parseDocument(source, 'bad.md')
      expect(result.diagnostics.some(d => d.code === 'malformed-yaml')).toBe(true)
      expect(result.body).toBe('Body')
    })

    it('rejects frontmatter that is not a mapping', () => {
      const result = parseDocument('---\n- a\n- b\n---\nBody', 'list.md')
      expect(result.diagnostics.some(d => d.code === 'frontmatter-not-mapping')).toBe(true)
    })
  })

  describe('unknown nested user fields preserved', () => {
    it('keeps nested user data intact', () => {
      const result = parseDocument(
        '---\nprofile: null\nuser:\n  nested:\n    key: value\n---\n# Title',
        'nested.md',
      )
      expect(result.data).toEqual({
        profile: null,
        user: { nested: { key: 'value' } },
      })
      expect(result.settings.profile).toBeNull()
    })
  })

  describe('formula strings preserved', () => {
    it('keeps formula strings as-is', () => {
      const result = parseDocument(
        '---\nformula: =1 + 1\n---\n# Title',
        'formula.md',
      )
      expect(result.data.formula).toBe('=1 + 1')
      expect(result.diagnostics).toEqual([])
    })
  })

  describe('label fallbacks', () => {
    it('uses first heading as label when title absent', () => {
      const result = parseDocument('# My Heading\n\nSome text', 'heading.md')
      expect(result.label).toBe('My Heading')
    })

    it('uses filename when no title or heading', () => {
      const result = parseDocument('Just plain text', 'plain.md')
      expect(result.label).toBe('plain')
    })
  })

  describe('CRLF line endings', () => {
    it('parses correctly with CRLF line endings', () => {
      const source = '# Heading\r\nSome text\r\n'
      const result = parseDocument(source, 'crlf.md')
      expect(result.label).toBe('Heading')
      expect(result.body).toBe(source)
      expect(result.bodyStartLine).toBe(1)
    })
  })
})