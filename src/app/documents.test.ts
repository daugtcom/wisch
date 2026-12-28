import { describe, expect, it } from 'vitest'
import { MemoryWorkspace, readText } from '../storage'
import { addStarterTemplates, copyStarterTemplate, createDocument, createFromTemplate, ensureExample, EXAMPLE_PATH, STARTER_TEMPLATES } from './documents'
import { currentCore } from '../core-wasm'
import { classifyFile } from '../core-wasm/workspace'
import { trackDocument } from '../core-wasm/track'
import { analyzeEditorSource, fileNameFor } from './preview-source'

/** Analyses `source` as the editor does, in a workspace holding only `files`. */
async function analyze(source: string, path: string, files: Record<string, string> = {}) {
  const provider = new MemoryWorkspace(files).open()
  return analyzeEditorSource(provider, undefined, path, source)
}

describe('createDocument', () => {
  it('names the file after the label and never replaces an existing file', async () => {
    const workspace = new MemoryWorkspace({ 'Offer.md': 'keep me' })
    const provider = workspace.open()
    expect(await createDocument(provider, '# Offer\n\nHello')).toBe('Offer 2.md')
    expect(await createDocument(provider, '# Offer\n\nAgain')).toBe('Offer 3.md')
    expect(await readText(provider, 'Offer.md')).toMatchObject({ ok: true, value: { text: 'keep me' } })
  })

  it('falls back to Untitled and strips characters files cannot hold', async () => {
    expect(await fileNameFor('just some text')).toBe('Untitled.md')
    expect(await fileNameFor('---\ntitle: "A/B: draft?"\n---\n')).toBe('A B draft.md')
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
  it('saves an editable copy with version checks and preserves a concurrent edit', async () => {
    const workspace = new MemoryWorkspace()
    const provider = workspace.open()
    const path = await copyStarterTemplate(provider, STARTER_TEMPLATES[1])
    const tracker = await trackDocument(provider, path)
    try {
      expect(await tracker.save('# Saved')).toMatchObject({ ok: true })
      tracker.edit('# Local')
      await workspace.outside.write(path, new TextEncoder().encode('# External'))
      expect(await tracker.save('# Local')).toMatchObject({ ok: false, conflict: { externalSource: '# External' } })
      expect(await readText(provider, path)).toMatchObject({ value: { text: '# External' } })
    } finally {
      tracker.dispose()
    }
  })

  it('copies a starter into templates/ without replacing an existing template', async () => {
    const provider = new MemoryWorkspace({ 'templates/letter.md': 'Private edits' }).open()
    const letter = STARTER_TEMPLATES[0]
    const path = await copyStarterTemplate(provider, letter)
    expect(classifyFile(path)).toMatchObject({ kind: 'template', id: 'letter 2' })
    expect(await readText(provider, path)).toMatchObject({ value: { text: letter.source } })
    expect(await readText(provider, 'templates/letter.md')).toMatchObject({ value: { text: 'Private edits' } })
  })

  it('adds only the missing starters, so deleted ones come back and edited ones are kept', async () => {
    const provider = new MemoryWorkspace({ 'templates/letter.md': 'Private edits' }).open()
    expect(await addStarterTemplates(provider)).toEqual(['templates/nda.md', 'templates/invoice.md'])
    expect(await readText(provider, 'templates/letter.md')).toMatchObject({ value: { text: 'Private edits' } })
    expect(await readText(provider, 'templates/nda.md')).toMatchObject({ value: { text: STARTER_TEMPLATES[1].source } })
    expect(await readText(provider, 'templates/invoice.md')).toMatchObject({ value: { text: STARTER_TEMPLATES[2].source } })
    expect(await addStarterTemplates(provider)).toEqual([])
  })

  it('previews unsaved edits to nested templates and uses the edited source in a separate document', async () => {
    const path = 'templates/contracts/nda.md'
    const provider = new MemoryWorkspace({ [path]: '# Original' }).open()
    const source = '# Revised\n\nNew terms.'
    const preview = await analyzeEditorSource(provider, undefined, path, source)
    expect(preview.analysis.typst).toContain('New terms.')
    const doc = await createFromTemplate(provider, { id: 'contracts/nda', source })
    expect(await readText(provider, doc)).toMatchObject({ value: { text: `---\ntemplate: contracts/nda\n---\n${source}` } })
    expect(await readText(provider, path)).toMatchObject({ value: { text: '# Original' } })
  })

  it('adds the template name to the copy', async () => {
    const provider = new MemoryWorkspace().open()
    const path = await createFromTemplate(provider, { id: 'nda', source: '---\ntitle: Mutual NDA\n---\nBody\n' })
    expect(await readText(provider, path)).toMatchObject({ ok: true, value: { text: '---\ntitle: Mutual NDA\ntemplate: nda\n---\nBody\n' } })
  })

  it('adds frontmatter when the template has none and replaces an older template name', async () => {
    const { setTemplateField } = currentCore()
    expect(await setTemplateField('Body\n', 'letter')).toBe('---\ntemplate: letter\n---\nBody\n')
    expect(await setTemplateField('---\ntemplate: old\ntitle: T\n---\nBody\n', 'new')).toBe('---\ntemplate: new\ntitle: T\n---\nBody\n')
  })
})

describe('analyzeEditorSource', () => {
  it('labels by title, then heading, then filename', async () => {
    expect((await analyze('---\ntitle: Offer\n---\n# Heading\n', 'a.md')).label).toBe('Offer')
    expect((await analyze('# Heading\n', 'a.md')).label).toBe('Heading')
    expect((await analyze('Text\n', 'bids/response.md')).label).toBe('response')
  })

  it('reports frontmatter and Markdown problems with source lines', async () => {
    const { problems } = await analyze('---\ntitle: [\n---\nText\n', 'a.md')
    expect(problems.some(problem => problem.severity === 'error')).toBe(true)
    const directive = (await analyze('---\ntitle: T\n---\n\n::unknown\n', 'a.md')).problems
    expect(directive).toEqual([expect.objectContaining({ severity: 'warning', line: 5 })])
  })

  it('resolves the built-in classic theme and plain layout', async () => {
    const { analysis } = await analyze('---\nrecipient:\n  name: Alex\n---\nDear Alex,\n', 'a.md')
    expect(analysis.data).toEqual({ recipient: { name: 'Alex' } })
    expect(analysis.settings).toMatchObject({ theme: 'classic', layout: 'plain' })
    expect(analysis.typst).toContain('Dear Alex,')
  })

  it('locates settings and layout problems on their frontmatter lines', async () => {
    const { problems, blocking } = await analyze('---\ntitle: T\nlayout: nope\n---\nBody\n', 'a.md')
    expect(problems).toEqual([expect.objectContaining({ code: 'missing-layout', line: 3 })])
    expect(blocking).toHaveLength(1)
    const invoice = await analyze('---\nlayout: invoice\nrecipient:\n  name: Alex\n---\nBody\n', 'a.md')
    expect(invoice.analysis.layout.declaration.fields).toHaveProperty('items')
    expect(invoice.problems).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'missing-required-field', message: expect.stringContaining('items') }),
    ]))
  })
})
