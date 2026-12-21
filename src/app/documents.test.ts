import { describe, expect, it } from 'vitest'
import { MemoryWorkspace, readText } from '../core/storage'
import { createDocument, createFromTemplate, ensureExample, EXAMPLE_PATH, withTemplateField } from './documents'
import { analyzeDocument, fileNameFor } from './preview-source'

describe('createDocument', () => {
  it('names the file after the label and never replaces an existing file', async () => {
    const workspace = new MemoryWorkspace({ 'Offer.md': 'keep me' })
    const provider = workspace.open()
    expect(await createDocument(provider, '# Offer\n\nHello')).toBe('Offer 2.md')
    expect(await createDocument(provider, '# Offer\n\nAgain')).toBe('Offer 3.md')
    expect(await readText(provider, 'Offer.md')).toMatchObject({ ok: true, value: { text: 'keep me' } })
  })

  it('falls back to Untitled and strips characters files cannot hold', () => {
    expect(fileNameFor('just some text')).toBe('Untitled.md')
    expect(fileNameFor('---\ntitle: "A/B: draft?"\n---\n')).toBe('A B draft.md')
  })
})

describe('ensureExample', () => {
  it('writes the example once and keeps the user\'s edits on later opens', async () => {
    const provider = new MemoryWorkspace().open()
    expect(await ensureExample(provider)).toBe(EXAMPLE_PATH)
    await provider.write(EXAMPLE_PATH, new TextEncoder().encode('edited'))
    await ensureExample(provider)
    expect(await readText(provider, EXAMPLE_PATH)).toMatchObject({ ok: true, value: { text: 'edited' } })
  })
})

describe('templates', () => {
  it('adds the template name to the copy', async () => {
    const provider = new MemoryWorkspace().open()
    const path = await createFromTemplate(provider, { id: 'nda', source: '---\ntitle: Mutual NDA\n---\nBody\n' })
    expect(await readText(provider, path)).toMatchObject({ ok: true, value: { text: '---\ntemplate: "nda"\ntitle: Mutual NDA\n---\nBody\n' } })
  })

  it('adds frontmatter when the template has none and replaces an older template name', () => {
    expect(withTemplateField('Body\n', 'letter')).toBe('---\ntemplate: "letter"\n---\nBody\n')
    expect(withTemplateField('---\ntemplate: old\ntitle: T\n---\nBody\n', 'new')).toBe('---\ntemplate: "new"\ntitle: T\n---\nBody\n')
  })
})

describe('analyzeDocument', () => {
  it('labels by title, then heading, then filename', () => {
    expect(analyzeDocument('---\ntitle: Offer\n---\n# Heading\n', 'a.md').label).toBe('Offer')
    expect(analyzeDocument('# Heading\n', 'a.md').label).toBe('Heading')
    expect(analyzeDocument('Text\n', 'bids/response.md').label).toBe('response')
  })

  it('reports frontmatter and Markdown problems with source lines', () => {
    const { problems } = analyzeDocument('---\ntitle: [\n---\nText\n', 'a.md')
    expect(problems.some(problem => problem.severity === 'error')).toBe(true)
    const directive = analyzeDocument('---\ntitle: T\n---\n\n::unknown\n', 'a.md').problems
    expect(directive).toEqual([expect.objectContaining({ severity: 'warning', line: 5 })])
  })

  it('renders the body on the built-in classic theme', () => {
    const { typst, fields } = analyzeDocument('---\nrecipient:\n  name: Alex\n---\nDear Alex,\n', 'a.md')
    expect(fields).toEqual({ recipient: { name: 'Alex' } })
    expect(typst).toContain('#set text(font: "Literata"')
    expect(typst).toContain('#show heading: set text(font: "Literata")')
    expect(typst).toContain('Dear Alex,')
  })
})
