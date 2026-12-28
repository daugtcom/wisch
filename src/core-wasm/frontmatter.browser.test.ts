import { beforeAll, describe, expect, it } from 'vitest'
import { MemoryWorkspace, readText, writeText } from '../storage'
import { currentCore, loadCore, type FieldPath } from './index'
import { sync } from './test-sync'

beforeAll(async () => { await loadCore() })

function setFieldValue(source: string, path: FieldPath, value: unknown) {
  return sync(currentCore().setFieldValue(source, path, value === undefined ? { remove: true } : { value }))
}

function getFieldValue(data: unknown, path: FieldPath) {
  return sync(currentCore().getFieldValue(data, path)).value
}

function replaceFrontmatterText(source: string, yaml: string) {
  return sync(currentCore().replaceFrontmatterText(source, yaml))
}

function dataOf(source: string) {
  return sync(currentCore().parseDocument(source, 'test.md')).data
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
    const { formatScalar } = currentCore()
    expect(sync(formatScalar(''))).toBe('""')
    expect(sync(formatScalar('yes'))).toBe('"yes"')
    expect(sync(formatScalar('line one\nline two'))).toBe('"line one\\nline two"')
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
    expect(setFieldValue(malformed, ['title'], 'X')).toEqual({ source: malformed, changed: false, error: expect.any(String) })
    const unclosed = '---\ntitle: Offer\n'
    expect(setFieldValue(unclosed, ['title'], 'X')).toEqual({ source: unclosed, changed: false, error: expect.any(String) })
    const listRoot = '---\n- a\n- b\n---\n'
    expect(setFieldValue(listRoot, ['title'], 'X')).toEqual({ source: listRoot, changed: false, error: expect.any(String) })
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

  it('can repair a reserved field while other diagnostics remain', () => {
    const source = '---\ntitle: false # keep\ntheme: 4\n---\nBody\n'
    expect(sync(currentCore().parseDocument(source, 'test.md')).diagnostics.map(d => d.code))
      .toEqual(['invalid-theme', 'invalid-title'])
    const result = setFieldValue(source, ['title'], 'Angebot')
    expect(result).toEqual({ source: source.replace('false', 'Angebot'), changed: true })
    expect(sync(currentCore().parseDocument(result.source, 'test.md')).diagnostics.map(d => d.code))
      .toEqual(['invalid-theme'])
  })

  it('keeps BOM, non-ASCII, CRLF and mixed body bytes', async () => {
    const source = '\uFEFF---\r\n# Grüße 🦊\r\n"équipe": Zürich\r\ntitle: Déjà # révision\r\n---\r\nÜbersicht\n🦊'
    const provider = new MemoryWorkspace({ 'test.md': source }).open()
    const file = await readText(provider, 'test.md')
    if (!file.ok) throw new Error('Could not read the test document')
    const next = setFieldValue(file.value.text, ['title'], 'Neu 🧾').source
    expect(next).toBe(source.replace('Déjà', 'Neu 🧾'))
    expect(await writeText(provider, 'test.md', next, file.value.versionTag)).toMatchObject({ ok: true })
    const saved = await provider.read('test.md')
    expect(saved).toMatchObject({ ok: true, value: { bytes: new TextEncoder().encode(next) } })
    expect(sync(currentCore().frontmatterFieldLine(next, 'title'))).toBe(4)
    expect(next.slice(sync(currentCore().frontmatterRegion(next)).bodyOffset)).toBe('Übersicht\n🦊')
    const bare = '\uFEFFÜbersicht\r\n'
    expect(setFieldValue(bare, ['title'], 'Öl').source).toBe('\uFEFF---\r\ntitle: Öl\r\n---\r\nÜbersicht\r\n')
    expect(replaceFrontmatterText(bare, 'title: Öl').source).toBe('\uFEFF---\r\ntitle: Öl\r\n---\r\nÜbersicht\r\n')
  })

  it('patches a nonempty flow root and nested flow collections in place', () => {
    const source = '---\n{title: Déjà, billing: {name: "Sam"}, items: [One, Two]} # keep\n---\nBody\n'
    const title = setFieldValue(source, ['title'], 'New, quoted')
    expect(title.source).toBe(source.replace('Déjà', '"New, quoted"'))
    const person = setFieldValue(title.source, ['billing', 'name'], 'Alex')
    expect(person.source).toBe(title.source.replace('"Sam"', '"Alex"'))
    const added = setFieldValue(person.source, ['billing', 'email'], 'a@b.test')
    expect(added.source).toBe(person.source.replace('"Alex"', '"Alex", "email": "a@b.test"'))
    const removed = setFieldValue(added.source, ['items', 0], undefined)
    expect(removed.source).toBe(added.source.replace('[One, Two]', '[Two]'))
    expect(dataOf(removed.source).items).toEqual(['Two'])
  })

  it('keeps comments on headers when materializing and replacing collections', () => {
    const source = '---\r\nbilling: {} # billing note\r\nintro: | # introduction\r\n  text\r\n---\r\nBody'
    const billing = setFieldValue(source, ['billing', 'name'], 'Alex')
    expect(billing.source).toBe(source.replace('billing: {} # billing note', 'billing: # billing note\r\n  name: Alex'))
    const intro = setFieldValue(billing.source, ['intro'], 'Short')
    expect(intro.source).toBe(billing.source.replace('intro: | # introduction\r\n  text', 'intro: Short # introduction'))
    const removed = setFieldValue(intro.source, ['intro'], undefined)
    expect(removed.source).toBe(intro.source.replace('intro: Short # introduction', '# introduction'))
  })

  it('does not mistake indented block-scalar content for the closing fence', () => {
    const source = '---\nintro: |\n  first\n  ---\n  last\ntitle: T\n---\nBody\n'
    expect(dataOf(source).intro).toBe('first\n---\nlast\n')
    expect(setFieldValue(source, ['title'], 'Next').source).toBe(source.replace('title: T', 'title: Next'))
    expect(replaceFrontmatterText(source, 'intro: |\n  ---\n').source).toBe('---\nintro: |\n  ---\n---\nBody\n')
  })

  it('refuses edits that would discard comments or change an alias elsewhere', () => {
    const source = '---\nrecipient:\n  # keep this detail\n  name: Alex\ntitle: T\n---\nBody'
    expect(setFieldValue(source, ['recipient'], undefined)).toEqual({ source, changed: false, error: expect.any(String) })
    const anchor = '---\ntitle: &name Alex\nother: *name\n---\nBody'
    expect(setFieldValue(anchor, ['title'], 'Sam')).toEqual({ source: anchor, changed: false, error: expect.any(String) })
  })

  it('writes a scalar beside its key when it replaces a block collection', () => {
    const source = '---\nrecipient:\n  name: Alex\nafter: x\n---\n'
    expect(setFieldValue(source, ['recipient'], 'Sam').source).toBe('---\nrecipient: Sam\nafter: x\n---\n')
  })

  it('escapes pasted Unicode line separators', () => {
    const value = 'one\u2028two\u2029three'
    const result = setFieldValue('---\ntitle: T\n---\n', ['title'], value)
    expect(result.source).toBe('---\ntitle: "one\\u2028two\\u2029three"\n---\n')
    expect(dataOf(result.source).title).toBe(value)
  })

  it('refuses list removals it cannot do without damaging the list', () => {
    for (const [source, path] of [
      ['---\nitems:\n  - a: 1\n    b: 2\n---\n', ['items', 0, 'a']],
      ['---\nitems:\n  -\n    a: 1\n  -\n    a: 2\n---\n', ['items', 0]],
      ['---\nitems:\n  - a: 1 # c\n  - a: 2\n---\n', ['items', 0]],
    ] as const) {
      expect(setFieldValue(source, path, undefined)).toEqual({ source, changed: false, error: expect.any(String) })
    }
  })

  it('refuses to truncate list indexes or replace unrelated unpaired surrogates', () => {
    const source = '---\nitems:\n  - First\n---\nBody\n'
    expect(setFieldValue(source, ['items', 2 ** 32], 'Wrong')).toEqual({ source, changed: false, error: expect.any(String) })
    const draft = source + '\uD800'
    expect(setFieldValue(draft, ['items', 0], 'New')).toEqual({ source: draft, changed: false, error: expect.any(String) })
    expect(setFieldValue(source, ['items', 0], '\uD800')).toEqual({ source, changed: false, error: expect.any(String) })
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

  it('allows raw syntax repairs but refuses inserted fence lines', () => {
    const source = '---\ntitle: [bad\n---\nBody\n'
    expect(replaceFrontmatterText(source, 'title: Repaired').source).toBe('---\ntitle: Repaired\n---\nBody\n')
    expect(replaceFrontmatterText(source, 'title: T\n---\n').source).toBe(source)
  })
})

describe('frontmatterRegion', () => {
  it('locates the frontmatter text', () => {
    const { frontmatterRegion } = currentCore()
    const source = '---\r\ntitle: T\r\n---\r\nBody\r\n'
    expect(sync(frontmatterRegion(source))).toMatchObject({ status: 'open', text: 'title: T\r\n' })
    expect(sync(frontmatterRegion('Body\n'))).toMatchObject({ status: 'none', text: '' })
    expect(sync(frontmatterRegion('---\ntitle: T\n'))).toMatchObject({ status: 'unclosed' })
  })
})
