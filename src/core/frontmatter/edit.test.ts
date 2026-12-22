import { describe, expect, it } from 'vitest'
import { parseDocument } from './index'
import {
  formatScalar,
  frontmatterRegion,
  getFieldValue,
  replaceFrontmatterText,
  setFieldValue,
} from './edit'

function dataOf(source: string) {
  return parseDocument(source, 'test.md').data as Record<string, unknown>
}

describe('getFieldValue', () => {
  const data = { recipient: { name: 'Alex' }, items: [{ quantity: 2 }], title: 'Offer' }

  it('reads top-level, nested and list values', () => {
    expect(getFieldValue(data, ['title'])).toBe('Offer')
    expect(getFieldValue(data, ['recipient', 'name'])).toBe('Alex')
    expect(getFieldValue(data, ['items', 0, 'quantity'])).toBe(2)
  })

  it('returns undefined for missing paths', () => {
    expect(getFieldValue(data, ['missing'])).toBeUndefined()
    expect(getFieldValue(data, ['recipient', 'email'])).toBeUndefined()
    expect(getFieldValue(data, ['items', 3])).toBeUndefined()
    expect(getFieldValue(data, ['title', 'nested'])).toBeUndefined()
    expect(getFieldValue({}, ['toString'])).toBeUndefined()
  })
})

describe('setFieldValue', () => {
  it('replaces an existing scalar and keeps comments and every other line', () => {
    const source = [
      '---',
      '# keep this comment',
      'title: Offer # inline note',
      'recipient:',
      '  name: Alex',
      'other: "quoted: value"',
      '---',
      '# Body',
      '',
      'Dear {{ recipient.name }}',
      '',
    ].join('\n')

    const result = setFieldValue(source, ['recipient', 'name'], 'Sam')
    expect(result.changed).toBe(true)
    expect(result.source).toBe(source.replace('  name: Alex', '  name: Sam'))
    expect(dataOf(result.source)).toMatchObject({ recipient: { name: 'Sam' } })
  })

  it('replaces a scalar with an inline comment without touching the comment', () => {
    const source = '---\ntitle: Offer # keep me\nother: 1\n---\nBody\n'
    const result = setFieldValue(source, ['title'], 'Offer 2')
    expect(result.source).toBe('---\ntitle: Offer 2 # keep me\nother: 1\n---\nBody\n')
  })

  it('quotes values that need quoting and writes typed scalars', () => {
    const source = '---\ntitle: Offer\ncount: 1\nflag: false\nday: 2026-12-21\n---\n'
    let next = setFieldValue(source, ['title'], 'Offer: Alex').source
    next = setFieldValue(next, ['count'], 24).source
    next = setFieldValue(next, ['flag'], true).source
    next = setFieldValue(next, ['day'], '2026-12-22').source
    expect(next).toBe(
      '---\ntitle: "Offer: Alex"\ncount: 24\nflag: true\nday: 2026-12-22\n---\n',
    )
    expect(dataOf(next)).toMatchObject({
      title: 'Offer: Alex',
      count: 24,
      flag: true,
      day: '2026-12-22',
    })
    expect(formatScalar('')).toBe('""')
    expect(formatScalar('yes')).toBe('"yes"')
    expect(formatScalar('line one\nline two')).toBe('"line one\\nline two"')
  })

  it('appends a missing top-level key without touching earlier lines', () => {
    const source = '---\n# note\ntitle: Offer\n---\nBody\n'
    const result = setFieldValue(source, ['theme'], 'modern')
    expect(result.source).toBe('---\n# note\ntitle: Offer\ntheme: modern\n---\nBody\n')
  })

  it('creates missing parent objects and lists for dotted paths', () => {
    let source = '---\ntitle: Offer\n---\nBody\n'
    source = setFieldValue(source, ['recipient', 'name'], 'Alex').source
    expect(source).toBe('---\ntitle: Offer\nrecipient:\n  name: Alex\n---\nBody\n')
    source = setFieldValue(source, ['items', 0, 'description'], 'Design').source
    expect(source).toBe(
      '---\ntitle: Offer\nrecipient:\n  name: Alex\nitems:\n  - description: Design\n---\nBody\n',
    )
    expect(dataOf(source)).toMatchObject({
      recipient: { name: 'Alex' },
      items: [{ description: 'Design' }],
    })
  })

  it('fills an empty key on its own line', () => {
    const source = '---\nrecipient:\n  name:\n---\nBody\n'
    const result = setFieldValue(source, ['recipient', 'name'], 'Alex')
    expect(result.source).toBe('---\nrecipient:\n  name: Alex\n---\nBody\n')
  })

  it('fills an empty top-level key with an object or list', () => {
    let source = '---\nbilling:\nitems:\n---\n'
    source = setFieldValue(source, ['billing', 'email'], 'a@b.test').source
    expect(source).toBe('---\nbilling:\n  email: a@b.test\nitems:\n---\n')
    source = setFieldValue(source, ['items', 0, 'name'], 'One').source
    expect(source).toBe(
      '---\nbilling:\n  email: a@b.test\nitems:\n  - name: One\n---\n',
    )
  })

  it('nests a new key inside an existing object', () => {
    const source = '---\nrecipient:\n  name: Alex\ntheme: classic\n---\n'
    const result = setFieldValue(source, ['recipient', 'address'], 'Main St 1')
    expect(result.source).toBe(
      '---\nrecipient:\n  name: Alex\n  address: Main St 1\ntheme: classic\n---\n',
    )
  })

  it('updates, adds and removes list item fields', () => {
    const source = [
      '---',
      'items:',
      '  - description: One',
      '    quantity: 2',
      '  - description: Two',
      '    quantity: 3',
      'after: x',
      '---',
      '',
    ].join('\n')

    const updated = setFieldValue(source, ['items', 1, 'quantity'], 4)
    expect(updated.source).toBe(source.replace('    quantity: 3', '    quantity: 4'))

    const added = setFieldValue(updated.source, ['items', 2], { description: 'Three', quantity: 1 })
    expect(added.source).toBe(
      updated.source.replace(
        'after: x',
        '  - description: Three\n    quantity: 1\nafter: x',
      ),
    )
    expect(dataOf(added.source)).toMatchObject({
      items: [
        { description: 'One', quantity: 2 },
        { description: 'Two', quantity: 4 },
        { description: 'Three', quantity: 1 },
      ],
      after: 'x',
    })

    const removed = setFieldValue(added.source, ['items', 1], undefined)
    expect(removed.source).toBe(
      [
        '---',
        'items:',
        '  - description: One',
        '    quantity: 2',
        '  - description: Three',
        '    quantity: 1',
        'after: x',
        '---',
        '',
      ].join('\n'),
    )
  })

  it('turns a list with its last item removed into an empty list', () => {
    const source = '---\nitems:\n  - description: One\nafter: x\n---\n'
    const result = setFieldValue(source, ['items', 0], undefined)
    expect(result.source).toBe('---\nitems: []\nafter: x\n---\n')
    expect(dataOf(result.source).items).toEqual([])
  })

  it('removes a key or nested key for workspace defaults', () => {
    const source = '---\ntheme: modern\nlayout: letter\n---\nBody\n'
    expect(setFieldValue(source, ['theme'], undefined).source).toBe(
      '---\nlayout: letter\n---\nBody\n',
    )
    const nested = '---\nrecipient:\n  name: Alex\n  address: Main\ntitle: T\n---\n'
    expect(setFieldValue(nested, ['recipient', 'address'], undefined).source).toBe(
      '---\nrecipient:\n  name: Alex\ntitle: T\n---\n',
    )
    const object = setFieldValue(nested, ['recipient'], undefined)
    expect(object.source).toBe('---\ntitle: T\n---\n')
  })

  it('removes profile by writing null or removing the key', () => {
    const source = '---\nprofile: daugt\ntitle: T\n---\n'
    expect(setFieldValue(source, ['profile'], null).source).toBe(
      '---\nprofile: null\ntitle: T\n---\n',
    )
    expect(dataOf(setFieldValue(source, ['profile'], null).source).profile).toBeNull()
  })

  it('creates frontmatter when missing, keeping the body byte for byte', () => {
    const result = setFieldValue('# Offer\n\nBody\n', ['title'], 'Offer')
    expect(result.source).toBe('---\ntitle: Offer\n---\n# Offer\n\nBody\n')
    const nested = setFieldValue('# Offer\n', ['recipient', 'name'], 'Alex')
    expect(nested.source).toBe('---\nrecipient:\n  name: Alex\n---\n# Offer\n')
  })

  it('handles empty frontmatter', () => {
    const result = setFieldValue('---\n---\nBody\n', ['theme'], 'modern')
    expect(result.source).toBe('---\ntheme: modern\n---\nBody\n')
  })

  it('keeps comments in comment-only frontmatter', () => {
    const result = setFieldValue('---\n# note\n---\nBody\n', ['theme'], 'modern')
    expect(result.source).toBe('---\n# note\ntheme: modern\n---\nBody\n')
  })

  it('preserves CRLF line endings', () => {
    const source = '---\r\ntitle: Offer\r\n---\r\nBody\r\n'
    expect(setFieldValue(source, ['title'], 'New').source).toBe(
      '---\r\ntitle: New\r\n---\r\nBody\r\n',
    )
    expect(setFieldValue(source, ['theme'], 'modern').source).toBe(
      '---\r\ntitle: Offer\r\ntheme: modern\r\n---\r\nBody\r\n',
    )
  })

  it('leaves malformed or unclosed frontmatter untouched', () => {
    const malformed = '---\ntitle: [unclosed\n---\nBody\n'
    expect(setFieldValue(malformed, ['title'], 'X')).toEqual({ source: malformed, changed: false })
    const unclosed = '---\ntitle: Offer\n'
    expect(setFieldValue(unclosed, ['title'], 'X')).toEqual({ source: unclosed, changed: false })
    const listRoot = '---\n- a\n- b\n---\n'
    expect(setFieldValue(listRoot, ['title'], 'X')).toEqual({ source: listRoot, changed: false })
  })

  it('rewrites flow collections only when a nested value is added to them', () => {
    const source = '---\nbilling: {}\nitems: []\ntitle: T\n---\n'
    const billing = setFieldValue(source, ['billing', 'email'], 'a@b.test')
    expect(billing.source).toBe(
      '---\nbilling:\n  email: a@b.test\nitems: []\ntitle: T\n---\n',
    )
    const items = setFieldValue(source, ['items', 0], { description: 'One' })
    expect(items.source).toBe(
      '---\nbilling: {}\nitems:\n  - description: One\ntitle: T\n---\n',
    )
    expect(dataOf(items.source)).toMatchObject({ items: [{ description: 'One' }], title: 'T' })
  })

  it('replaces a block scalar text field cleanly', () => {
    const source = '---\nintro: |\n  line one\n  line two\ntitle: T\n---\n'
    const result = setFieldValue(source, ['intro'], 'short')
    expect(result.source).toBe('---\nintro: short\ntitle: T\n---\n')
    expect(dataOf(result.source)).toMatchObject({ intro: 'short', title: 'T' })
  })

  it('returns changed false when nothing changed', () => {
    const source = '---\ntitle: T\n---\n'
    expect(setFieldValue(source, ['missing'], undefined)).toEqual({ source, changed: false })
    expect(setFieldValue(source, ['title'], 'T').changed).toBe(false)
  })
})

describe('replaceFrontmatterText', () => {
  it('replaces only the text between the delimiters', () => {
    const source = '---\ntitle: Old\n# c\n---\n# Body\n\n---\n'
    const result = replaceFrontmatterText(source, 'title: New\n# c\n')
    expect(result.source).toBe('---\ntitle: New\n# c\n---\n# Body\n\n---\n')
    expect(result.changed).toBe(true)
  })

  it('adds missing newlines and frontmatter blocks', () => {
    expect(replaceFrontmatterText('---\ntitle: Old\n---\nBody\n', 'title: New').source).toBe(
      '---\ntitle: New\n---\nBody\n',
    )
    expect(replaceFrontmatterText('Body\n', 'title: New').source).toBe(
      '---\ntitle: New\n---\nBody\n',
    )
    expect(replaceFrontmatterText('Body\n', '  ').changed).toBe(false)
    expect(replaceFrontmatterText('---\ntitle: Old\n', 'title: New').changed).toBe(false)
  })

  it('clears empty frontmatter', () => {
    expect(replaceFrontmatterText('---\ntitle: Old\n---\nBody\n', '').source).toBe(
      '---\n---\nBody\n',
    )
  })
})

describe('frontmatterRegion', () => {
  it('locates the frontmatter text', () => {
    const source = '---\r\ntitle: T\r\n---\r\nBody\r\n'
    expect(frontmatterRegion(source)).toMatchObject({ status: 'open', text: 'title: T\r\n' })
    expect(frontmatterRegion('Body\n')).toMatchObject({ status: 'none', text: '' })
    expect(frontmatterRegion('---\ntitle: T\n')).toMatchObject({ status: 'unclosed' })
  })
})
