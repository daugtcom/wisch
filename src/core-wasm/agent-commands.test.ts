import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { MemoryWorkspace } from '../storage/memory'
import { listEntries, readEntry } from './history'
import type { StorageProvider } from '../storage/provider'
import {
  agentCommandSchemas,
  createAgentCommands,
  type AgentCommands,
  type DocumentAnalysis,
  type RenderCallback,
  type RenderOutput,
} from './agent-commands'

const LAYOUT_FIELDS = `// ---
// fields:
//   title: { type: string, required: true }
//   amount: { type: number }
// profile:
//   name: { type: string }
// ---
#set page(margin: 20mm)
`

const PROFILE = JSON.stringify({ name: 'Daugt GmbH', address: 'Wien', theme: 'classic' })

interface SetupOptions {
  render?: (request: DocumentAnalysis) => RenderOutput | Promise<RenderOutput>
  browserLocale?: string
}

const defaultRender: RenderCallback = async () => ({
  pdf: new TextEncoder().encode('%PDF-fake'),
  pageCount: 2,
  pages: [new Uint8Array([1, 2]), new Uint8Array([3, 4])],
  warnings: ['layout warning'],
})

async function setup(files: Record<string, string> = {}, options: SetupOptions = {}) {
  const workspace = new MemoryWorkspace(files)
  const provider = workspace.open()
  const renderMock = vi.fn<RenderCallback>(options.render ?? defaultRender)
  let tick = 0
  const commands = createAgentCommands({
    provider,
    render: renderMock,
    browserLocale: options.browserLocale ?? 'en-GB',
    now: () => new Date(Date.UTC(2026, 11, 21, 10, 0, tick++)),
  })
  return { workspace, provider, commands, renderMock }
}

async function fileText(provider: StorageProvider, path: string): Promise<string> {
  const result = await provider.read(path)
  if (!result.ok) throw new Error(`read failed: ${result.error.code}`)
  return new TextDecoder().decode(result.value.bytes)
}

async function currentTag(provider: StorageProvider, path: string): Promise<string> {
  const result = await provider.read(path)
  if (!result.ok) throw new Error(`read failed: ${result.error.code}`)
  return result.value.versionTag
}

const DOC_WITH_COMMENTS = `---
# keep this comment
title: Offer # inline comment
counterparty:
  name: Alex
  city: Wien
# trailing comment
count: 2
---
Dear {{ counterparty.name }},

Keep every byte of this body.
`

describe('agent command schemas', () => {
  it('exports a JSON-schema-like input and output description for all 12 tools', async () => {
    const expected = [
      'list_workspace',
      'read_file',
      'get_layout_fields',
      'create_document',
      'set_field',
      'replace_text',
      'write_document',
      'write_file',
      'validate',
      'render_preview',
      'save_version',
      'prepare_export',
    ]
    const schemas = await agentCommandSchemas()
    expect(schemas.map(schema => schema.name)).toEqual(expected)
    for (const schema of schemas) {
      expect(schema.description.length).toBeGreaterThan(0)
      expect(schema.inputSchema.type).toBe('object')
      expect(schema.outputSchema.anyOf).toHaveLength(2)
    }
    expect(schemas).toHaveLength(12)
  })

  it('is byte-identical to the recorded fixture', async () => {
    const fixture = readFileSync(new URL('../../fixtures/core/agent-schemas.json', import.meta.url), 'utf8')
    expect(JSON.stringify(await agentCommandSchemas(), null, 2) + '\n').toBe(fixture)
  })
})

describe('workspace reading commands', () => {
  it('lists workspace files with their kinds and version tags', async () => {
    const { commands } = await setup({
      'wisch.json': '{}',
      'profiles/daugt.json': PROFILE,
      'themes/ocean/theme.json': '{"name":"Ocean"}',
      'layouts/custom.typ': LAYOUT_FIELDS,
      'templates/nda.md': '---\ntitle: NDA\n---\nBody\n',
      'bids/response.md': '# Offer\n',
      'bids/logo.png': 'png',
      '.wisch/hidden.md': 'ignored',
    })
    const result = await commands.list_workspace()
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const byPath = new Map(result.value.files.map(file => [file.path, file]))
    expect(byPath.has('.wisch/hidden.md')).toBe(false)
    expect(byPath.get('bids/response.md')).toMatchObject({ kind: 'document' })
    expect(byPath.get('bids/logo.png')).toMatchObject({ kind: 'asset' })
    expect(byPath.get('templates/nda.md')).toMatchObject({ kind: 'template', id: 'nda' })
    expect(byPath.get('profiles/daugt.json')).toMatchObject({ kind: 'profile', id: 'daugt' })
    expect(byPath.get('themes/ocean/theme.json')).toMatchObject({ kind: 'theme', id: 'ocean' })
    expect(byPath.get('layouts/custom.typ')).toMatchObject({ kind: 'layout', id: 'custom' })
    expect(byPath.get('wisch.json')).toMatchObject({ kind: 'workspace-settings' })
    for (const file of result.value.files) {
      expect(typeof file.versionTag).toBe('string')
    }
  })

  it('reads a file with content, kind and version tag', async () => {
    const { commands, provider } = await setup({ 'bids/response.md': '# Offer\n' })
    const result = await commands.read_file({ path: 'bids/response.md' })
    expect(result).toEqual({
      ok: true,
      value: {
        path: 'bids/response.md',
        content: '# Offer\n',
        versionTag: await currentTag(provider, 'bids/response.md'),
        kind: 'document',
      },
    })
    const missing = await commands.read_file({ path: 'missing.md' })
    expect(missing).toMatchObject({ ok: false, error: { code: 'not-found' } })
  })

  it('reads a layout field declaration', async () => {
    const { commands } = await setup({ 'layouts/custom.typ': LAYOUT_FIELDS })
    const result = await commands.get_layout_fields({ layout: 'custom' })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.layout).toBe('custom')
    expect(result.value.fields.title).toMatchObject({ type: 'string', required: true })
    expect(result.value.fields.amount).toMatchObject({ type: 'number', required: false })
    expect(result.value.profile.name).toMatchObject({ type: 'string' })
    expect(result.value.diagnostics).toEqual([])

    const missing = await commands.get_layout_fields({ layout: 'nope' })
    expect(missing).toMatchObject({ ok: false, error: { code: 'not-found' } })
  })
})

describe('create_document', () => {
  it('creates a blank document with workspace defaults and a created history entry', async () => {
    const { commands, provider } = await setup({
      'wisch.json': JSON.stringify({ profile: 'daugt', theme: 'classic', layout: 'plain', locale: 'de-DE' }),
      'profiles/daugt.json': PROFILE,
    })
    const result = await commands.create_document({
      path: 'bids/offer.md',
      baseVersionTag: null,
      title: 'Offer for Alex',
    })
    expect(result.ok).toBe(true)
    const text = await fileText(provider, 'bids/offer.md')
    expect(text).toContain('title: Offer for Alex')
    expect(text).toContain('profile: daugt')
    expect(text).toContain('theme: classic')
    expect(text).toContain('layout: plain')
    expect(text).toContain('locale: de-DE')
    const entries = await listEntries(provider, 'bids/offer.md')
    expect(entries.ok).toBe(true)
    if (entries.ok) expect(entries.value.map(entry => entry.kind)).toContain('created')
  })

  it('copies a template and adds the template field', async () => {
    const { commands, provider } = await setup({
      'templates/nda.md': '---\ntitle: Mutual NDA\nterm_months: 24\n---\nConfidentiality lasts {{ term_months }} months.\n',
    })
    const result = await commands.create_document({
      path: 'contracts/nda-acme.md',
      baseVersionTag: null,
      template: 'nda',
    })
    expect(result.ok).toBe(true)
    const text = await fileText(provider, 'contracts/nda-acme.md')
    expect(text).toContain('title: Mutual NDA')
    expect(text).toContain('template: nda')
    expect(text).toContain('Confidentiality lasts {{ term_months }} months.')
    expect(text).toContain('layout: plain')
  })

  it('rejects creating over an existing file (stale) and missing templates', async () => {
    const { commands, provider } = await setup({ 'doc.md': 'Original\n' })
    const tag = await currentTag(provider, 'doc.md')
    const result = await commands.create_document({ path: 'doc.md', baseVersionTag: null })
    expect(result).toEqual({ ok: false, error: { code: 'stale', currentVersionTag: tag } })
    expect(await fileText(provider, 'doc.md')).toBe('Original\n')

    const missing = await commands.create_document({
      path: 'new.md',
      baseVersionTag: null,
      template: 'nope',
    })
    expect(missing).toMatchObject({ ok: false, error: { code: 'not-found' } })
  })
})

describe('set_field', () => {
  it('changes only the targeted frontmatter bytes and preserves comments, other fields and body', async () => {
    const { commands, provider } = await setup({ 'doc.md': DOC_WITH_COMMENTS })
    const tag = await currentTag(provider, 'doc.md')
    const result = await commands.set_field({
      path: 'doc.md',
      baseVersionTag: tag,
      field: 'counterparty.name',
      value: 'Sam',
    })
    expect(result.ok).toBe(true)
    const expected = DOC_WITH_COMMENTS.replace('name: Alex', 'name: Sam')
    expect(await fileText(provider, 'doc.md')).toBe(expected)
    if (result.ok) expect(result.value.versionTag).not.toBe(tag)

    const nextTag = await currentTag(provider, 'doc.md')
    const second = await commands.set_field({
      path: 'doc.md',
      baseVersionTag: nextTag,
      field: 'title',
      value: 'New Offer',
    })
    expect(second.ok).toBe(true)
    expect(await fileText(provider, 'doc.md')).toBe(expected.replace('Offer # inline', 'New Offer # inline'))
  })

  it('adds fields and creates frontmatter when the document has none', async () => {
    const { commands, provider } = await setup({ 'plain.md': 'Hello world\n' })
    const tag = await currentTag(provider, 'plain.md')
    const result = await commands.set_field({
      path: 'plain.md',
      baseVersionTag: tag,
      field: 'recipient.name',
      value: 'Alex',
    })
    expect(result.ok).toBe(true)
    const text = await fileText(provider, 'plain.md')
    expect(text.startsWith('---\n')).toBe(true)
    expect(text).toContain('recipient:\n  name: Alex')
    expect(text.endsWith('---\nHello world\n')).toBe(true)
  })

  it('rejects invalid source without writing, and records the old source as an agent-edit history entry', async () => {
    const { commands, provider } = await setup({ 'broken.md': '---\ntitle: [unclosed\n---\nBody\n' })
    const tag = await currentTag(provider, 'broken.md')
    const rejected = await commands.set_field({
      path: 'broken.md',
      baseVersionTag: tag,
      field: 'title',
      value: 'Fixed',
    })
    expect(rejected).toMatchObject({ ok: false, error: { code: 'invalid-source' } })
    expect(await currentTag(provider, 'broken.md')).toBe(tag)

    const { commands: commands2, provider: provider2 } = await setup({ 'doc.md': DOC_WITH_COMMENTS })
    const tag2 = await currentTag(provider2, 'doc.md')
    const ok = await commands2.set_field({
      path: 'doc.md',
      baseVersionTag: tag2,
      field: 'count',
      value: 3,
    })
    expect(ok.ok).toBe(true)
    const entries = await listEntries(provider2, 'doc.md')
    expect(entries.ok).toBe(true)
    if (entries.ok) {
      expect(entries.value[0]).toMatchObject({ kind: 'agent-edit' })
      const source = await readEntry(provider2, 'doc.md', entries.value[0].id)
      expect(source).toEqual({ ok: true, value: DOC_WITH_COMMENTS })
    }
  })

  it('rejects a stale version tag', async () => {
    const { commands, provider } = await setup({ 'doc.md': DOC_WITH_COMMENTS })
    const oldTag = await currentTag(provider, 'doc.md')
    const first = await commands.set_field({
      path: 'doc.md',
      baseVersionTag: oldTag,
      field: 'count',
      value: 5,
    })
    expect(first.ok).toBe(true)
    const afterFirst = await fileText(provider, 'doc.md')
    const newTag = await currentTag(provider, 'doc.md')

    const stale = await commands.set_field({
      path: 'doc.md',
      baseVersionTag: oldTag,
      field: 'count',
      value: 99,
    })
    expect(stale).toEqual({ ok: false, error: { code: 'stale', currentVersionTag: newTag } })
    expect(await fileText(provider, 'doc.md')).toBe(afterFirst)
  })

  it('rejects setting a value that makes the document invalid', async () => {
    const { commands, provider } = await setup({ 'doc.md': '---\ntitle: Offer\n---\nBody\n' })
    const tag = await currentTag(provider, 'doc.md')
    const result = await commands.set_field({
      path: 'doc.md',
      baseVersionTag: tag,
      field: 'profile',
      value: 42,
    })
    expect(result).toMatchObject({ ok: false, error: { code: 'invalid-source' } })
    expect(await fileText(provider, 'doc.md')).toBe('---\ntitle: Offer\n---\nBody\n')
  })
})

describe('replace_text', () => {
  it('replaces exact text and preserves every other byte', async () => {
    const { commands, provider } = await setup({ 'doc.md': '# Offer\n\nHello Alex.\n' })
    const tag = await currentTag(provider, 'doc.md')
    const result = await commands.replace_text({
      path: 'doc.md',
      baseVersionTag: tag,
      find: 'Alex',
      replace: 'Sam',
    })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value.replaced).toBe(1)
    expect(await fileText(provider, 'doc.md')).toBe('# Offer\n\nHello Sam.\n')
    const entries = await listEntries(provider, 'doc.md')
    if (entries.ok) {
      expect(entries.value[0]).toMatchObject({ kind: 'agent-edit' })
      const old = await readEntry(provider, 'doc.md', entries.value[0].id)
      expect(old).toEqual({ ok: true, value: '# Offer\n\nHello Alex.\n' })
    }
  })

  it('fails with not-found for missing text', async () => {
    const { commands, provider } = await setup({ 'doc.md': 'Hello Alex.\n' })
    const tag = await currentTag(provider, 'doc.md')
    const result = await commands.replace_text({
      path: 'doc.md',
      baseVersionTag: tag,
      find: 'Nobody',
      replace: 'X',
    })
    expect(result).toMatchObject({ ok: false, error: { code: 'not-found' } })
    expect(await fileText(provider, 'doc.md')).toBe('Hello Alex.\n')
  })

  it('fails with ambiguous when the text occurs more than once, unless occurrence selects one', async () => {
    const source = 'One Alex, two Alex, three Alex.\n'
    const { commands, provider } = await setup({ 'doc.md': source })
    const tag = await currentTag(provider, 'doc.md')
    const ambiguous = await commands.replace_text({
      path: 'doc.md',
      baseVersionTag: tag,
      find: 'Alex',
      replace: 'Sam',
    })
    expect(ambiguous).toMatchObject({ ok: false, error: { code: 'ambiguous', count: 3 } })
    expect(await fileText(provider, 'doc.md')).toBe(source)

    const second = await commands.replace_text({
      path: 'doc.md',
      baseVersionTag: tag,
      find: 'Alex',
      replace: 'Sam',
      occurrence: 2,
    })
    expect(second.ok).toBe(true)
    expect(await fileText(provider, 'doc.md')).toBe('One Alex, two Sam, three Alex.\n')

    const newTag = await currentTag(provider, 'doc.md')
    const outOfRange = await commands.replace_text({
      path: 'doc.md',
      baseVersionTag: newTag,
      find: 'Alex',
      replace: 'Sam',
      occurrence: 5,
    })
    expect(outOfRange).toMatchObject({ ok: false, error: { code: 'not-found' } })
  })

  it('rejects a stale version tag', async () => {
    const { commands, provider } = await setup({ 'doc.md': 'Hello\n' })
    const tag = await currentTag(provider, 'doc.md')
    await commands.replace_text({ path: 'doc.md', baseVersionTag: tag, find: 'Hello', replace: 'Hi' })
    const newTag = await currentTag(provider, 'doc.md')
    const stale = await commands.replace_text({
      path: 'doc.md',
      baseVersionTag: tag,
      find: 'Hi',
      replace: 'Bye',
    })
    expect(stale).toEqual({ ok: false, error: { code: 'stale', currentVersionTag: newTag } })
    expect(await fileText(provider, 'doc.md')).toBe('Hi\n')
  })
})

describe('write_document', () => {
  it('replaces a whole document, creates history and rejects stale tags', async () => {
    const { commands, provider } = await setup({ 'doc.md': 'Old source\n' })
    const tag = await currentTag(provider, 'doc.md')
    const result = await commands.write_document({
      path: 'doc.md',
      baseVersionTag: tag,
      content: 'New source\n',
    })
    expect(result.ok).toBe(true)
    expect(await fileText(provider, 'doc.md')).toBe('New source\n')
    const entries = await listEntries(provider, 'doc.md')
    if (entries.ok) {
      expect(entries.value[0]).toMatchObject({ kind: 'agent-edit' })
      expect(await readEntry(provider, 'doc.md', entries.value[0].id)).toEqual({ ok: true, value: 'Old source\n' })
    }
    const newTag = await currentTag(provider, 'doc.md')
    const stale = await commands.write_document({
      path: 'doc.md',
      baseVersionTag: tag,
      content: 'Should not overwrite\n',
    })
    expect(stale).toEqual({ ok: false, error: { code: 'stale', currentVersionTag: newTag } })
    expect(await fileText(provider, 'doc.md')).toBe('New source\n')

    const created = await commands.write_document({
      path: 'nested/new.md',
      baseVersionTag: null,
      content: '# New\n',
    })
    expect(created.ok).toBe(true)
    expect(await fileText(provider, 'nested/new.md')).toBe('# New\n')
  })
})

describe('write_file', () => {
  it('writes profiles, themes, layouts, templates and wisch.json', async () => {
    const { commands, provider } = await setup()
    const paths: Array<[string, string]> = [
      ['profiles/daugt.json', PROFILE],
      ['themes/ocean/theme.json', '{"name":"Ocean"}'],
      ['layouts/custom.typ', LAYOUT_FIELDS],
      ['templates/nda.md', '---\ntitle: NDA\n---\nBody\n'],
      ['wisch.json', '{"layout":"plain"}'],
    ]
    for (const [path, content] of paths) {
      const result = await commands.write_file({ path, baseVersionTag: null, content })
      expect(result.ok).toBe(true)
      expect(await fileText(provider, path)).toBe(content)
    }
    const profileTag = await currentTag(provider, 'profiles/daugt.json')
    const updated = await commands.write_file({
      path: 'profiles/daugt.json',
      baseVersionTag: profileTag,
      content: JSON.stringify({ name: 'Daugt AG' }),
    })
    expect(updated.ok).toBe(true)
    expect(JSON.parse(await fileText(provider, 'profiles/daugt.json'))).toEqual({ name: 'Daugt AG' })
  })

  it('refuses path escapes and non-writable files', async () => {
    const { commands, provider } = await setup()
    for (const path of ['../outside.md', 'profiles/../../escape.json', '/etc/passwd', 'a\\b.json']) {
      const result = await commands.write_file({ path, baseVersionTag: null, content: 'x' })
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.error.code).toBe('invalid-path')
    }
    for (const path of ['bids/doc.md', '.wisch/history/x.json', 'secret.txt', 'node_modules/x.json']) {
      const result = await commands.write_file({ path, baseVersionTag: null, content: 'x' })
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.error.code).toBe('path-not-allowed')
    }
    const listed = await provider.list()
    expect(listed.ok).toBe(true)
    if (listed.ok) expect(listed.value.filter(entry => entry.kind === 'file')).toEqual([])
  })

  it('rejects stale tags and invalid wisch.json', async () => {
    const { commands, provider } = await setup({ 'profiles/daugt.json': PROFILE })
    const tag = await currentTag(provider, 'profiles/daugt.json')
    const createExisting = await commands.write_file({
      path: 'profiles/daugt.json',
      baseVersionTag: null,
      content: '{}',
    })
    expect(createExisting).toEqual({ ok: false, error: { code: 'stale', currentVersionTag: tag } })
    await commands.write_file({ path: 'profiles/daugt.json', baseVersionTag: tag, content: '{"name":"B"}' })
    const newTag = await currentTag(provider, 'profiles/daugt.json')
    const stale = await commands.write_file({
      path: 'profiles/daugt.json',
      baseVersionTag: tag,
      content: '{"name":"C"}',
    })
    expect(stale).toEqual({ ok: false, error: { code: 'stale', currentVersionTag: newTag } })
    expect(await fileText(provider, 'profiles/daugt.json')).toBe('{"name":"B"}')

    const badSettings = await commands.write_file({
      path: 'wisch.json',
      baseVersionTag: null,
      content: 'not json',
    })
    expect(badSettings).toMatchObject({ ok: false, error: { code: 'invalid-source' } })
  })
})

describe('validate', () => {
  const goodDocument = `---
title: Offer
layout: plain
profile: null
locale: en-GB
items:
  - { description: Work, quantity: 2, unit_price: 10 }
subtotal: =sum(items, quantity * unit_price)
total: =subtotal * 2
---
# Offer
Dear Alex, total {{ total | number }}.
`

  it('passes a good document', async () => {
    const { commands } = await setup({ 'doc.md': goodDocument })
    const result = await commands.validate({ path: 'doc.md' })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.canExport).toBe(true)
    expect(result.value.blocking).toEqual([])
    expect(result.value.diagnostics.filter(d => d.severity === 'error')).toEqual([])
  })

  it('blocks a document with a missing required layout field', async () => {
    const { commands } = await setup({
      'layouts/custom.typ': LAYOUT_FIELDS,
      'broken.md': '---\nlayout: custom\nprofile: null\n---\nHello {{ amount }}\n',
    })
    const result = await commands.validate({ path: 'broken.md' })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.canExport).toBe(false)
    expect(result.value.blocking.map(d => d.code)).toContain('missing-required-field')
    expect(result.value.diagnostics).toContainEqual(expect.objectContaining({
      code: 'missing-required-field',
      source: 'layout',
      location: { field: 'title' },
    }))
  })

  it('passes a custom layout when required fields are present, even when the layout was just written', async () => {
    const { commands } = await setup({})
    await commands.write_file({ path: 'layouts/custom.typ', baseVersionTag: null, content: LAYOUT_FIELDS })
    await commands.write_document({
      path: 'invoice.md',
      baseVersionTag: null,
      content: '---\nlayout: custom\nprofile: null\ntitle: Invoice\namount: 42\n---\nTotal {{ amount }}.\n',
    })
    const result = await commands.validate({ path: 'invoice.md' })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.canExport).toBe(true)
    expect(result.value.diagnostics.filter(d => d.severity === 'error')).toEqual([])
  })

  it('reports resolution, formula, placeholder, media and markdown problems', async () => {
    const { commands } = await setup({
      'doc.md': `---
profile: missing
layout: custom
total: =nope + 1
---
Unknown {{ nowhere }}.
![Site](missing.png)
[broken](#nope)
`,
      'layouts/custom.typ': LAYOUT_FIELDS,
    })
    const result = await commands.validate({ path: 'doc.md' })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.canExport).toBe(false)
    const codes = new Set(result.value.diagnostics.map(d => d.code))
    expect(codes.has('missing-profile')).toBe(true)
    expect(codes.has('formula-unknown-field')).toBe(true)
    expect(codes.has('unknown-placeholder')).toBe(true)
    expect(codes.has('missing-media')).toBe(true)
    expect(codes.has('broken-reference')).toBe(true)
    expect(codes.has('missing-required-field')).toBe(true)
  })

  it('returns not-found for a missing document', async () => {
    const { commands } = await setup()
    const result = await commands.validate({ path: 'missing.md' })
    expect(result).toMatchObject({ ok: false, error: { code: 'not-found' } })
  })
})

describe('render_preview', () => {
  it('delegates to the injected renderer and returns pages and warnings', async () => {
    const { commands, renderMock } = await setup({ 'doc.md': '---\ntitle: Hi\n---\nHello world.\n' })
    const result = await commands.render_preview({ path: 'doc.md' })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.value.pageCount).toBe(2)
      expect(result.value.pages).toHaveLength(2)
      expect(result.value.warnings).toEqual(['layout warning'])
    }
    expect(renderMock).toHaveBeenCalledTimes(1)
    const request = renderMock.mock.calls[0][0] as DocumentAnalysis
    expect(request.path).toBe('doc.md')
    expect(request.typst.length).toBeGreaterThan(0)
    expect(request.canExport).toBe(true)
  })

  it('turns renderer failures into render-failed and reports a missing renderer', async () => {
    const failing = await setup(
      { 'doc.md': 'Hello\n' },
      { render: () => { throw new Error('typst exploded') } },
    )
    const failed = await failing.commands.render_preview({ path: 'doc.md' })
    expect(failed).toMatchObject({ ok: false, error: { code: 'render-failed', message: 'typst exploded' } })

    const workspace = new MemoryWorkspace({ 'doc.md': 'Hello\n' })
    const provider = workspace.open()
    const commands = createAgentCommands({ provider })
    const unsupported = await commands.render_preview({ path: 'doc.md' })
    expect(unsupported).toMatchObject({ ok: false, error: { code: 'not-supported' } })
  })
})

describe('prepare_export', () => {
  it('refuses a blocked document without rendering', async () => {
    const { commands, renderMock } = await setup({
      'layouts/custom.typ': LAYOUT_FIELDS,
      'broken.md': '---\nlayout: custom\nprofile: null\n---\nNo title field.\n',
    })
    const result = await commands.prepare_export({ path: 'broken.md' })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe('blocked')
      expect(result.error.blocking?.map(d => d.code)).toContain('missing-required-field')
    }
    expect(renderMock).not.toHaveBeenCalled()
  })

  it('returns the PDF when the document is exportable', async () => {
    const { commands, renderMock, provider } = await setup({
      'doc.md': '---\ntitle: Offer\nprofile: null\nlayout: plain\nlocale: en-GB\n---\nHello.\n',
    })
    const result = await commands.prepare_export({ path: 'doc.md' })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(new TextDecoder().decode(result.value.pdf)).toBe('%PDF-fake')
    expect(result.value.pageCount).toBe(2)
    expect(result.value.warnings).toEqual(['layout warning'])
    expect(renderMock).toHaveBeenCalledTimes(1)
    const entries = await listEntries(provider, 'doc.md')
    if (entries.ok) expect(entries.value.map(entry => entry.kind)).toContain('export')
  })
})

describe('save_version', () => {
  it('creates a named history entry and rejects stale tags', async () => {
    const { commands, provider } = await setup({ 'doc.md': 'Version one\n' })
    const tag = await currentTag(provider, 'doc.md')
    const saved = await commands.save_version({
      path: 'doc.md',
      baseVersionTag: tag,
      name: 'Sent to Alex',
    })
    expect(saved.ok).toBe(true)
    if (saved.ok) {
      expect(saved.value.entry).toMatchObject({ kind: 'named', name: 'Sent to Alex' })
    }
    const entries = await listEntries(provider, 'doc.md')
    expect(entries.ok).toBe(true)
    if (entries.ok) {
      expect(entries.value[0]).toMatchObject({ kind: 'named', name: 'Sent to Alex' })
      const source = await readEntry(provider, 'doc.md', entries.value[0].id)
      expect(source).toEqual({ ok: true, value: 'Version one\n' })
    }

    const stale = await commands.save_version({
      path: 'doc.md',
      baseVersionTag: 'old-tag',
      name: 'Old',
    })
    expect(stale).toEqual({ ok: false, error: { code: 'stale', currentVersionTag: tag } })

    const nameless = await commands.save_version({
      path: 'doc.md',
      baseVersionTag: tag,
      name: '   ',
    })
    expect(nameless).toMatchObject({ ok: false, error: { code: 'invalid-input' } })
  })

  it('uses the next simple number and keeps an optional note when no name is given', async () => {
    const { commands, provider } = await setup({ 'doc.md': 'Version one\n' })
    const tag = await currentTag(provider, 'doc.md')
    const first = await commands.save_version({ path: 'doc.md', baseVersionTag: tag, note: 'First offer' })
    expect(first.ok).toBe(true)
    if (first.ok) expect(first.value.entry).toMatchObject({ kind: 'named', name: 'v1', note: 'First offer' })
    const second = await commands.save_version({ path: 'doc.md', baseVersionTag: tag, note: '  ' })
    expect(second.ok).toBe(true)
    if (second.ok) expect(second.value.entry).toMatchObject({ kind: 'named', name: 'v2' })
    if (second.ok) expect(second.value.entry.note).toBeUndefined()
  })
})

describe('robustness and invalid input', () => {
  it('works with only a provider and never throws on invalid input', async () => {
    const workspace = new MemoryWorkspace({
      'doc.md': '---\ntitle: Offer\n---\nHello.\n',
      'profiles/daugt.json': PROFILE,
      'layouts/custom.typ': LAYOUT_FIELDS,
    })
    const provider = workspace.open()
    const commands: AgentCommands = createAgentCommands({ provider, browserLocale: 'en-GB' })
    const listed = await commands.list_workspace()
    expect(listed.ok).toBe(true)
    const validated = await commands.validate({ path: 'doc.md' })
    expect(validated.ok).toBe(true)
    if (validated.ok) expect(validated.value.canExport).toBe(true)

    const bad = await commands.set_field({
      path: 'doc.md',
      baseVersionTag: 123 as unknown as string,
      field: 'title',
      value: 'X',
    })
    expect(bad).toMatchObject({ ok: false, error: { code: 'invalid-input' } })
    const badPath = await commands.write_document({
      path: '../escape.md',
      baseVersionTag: null,
      content: 'x',
    })
    expect(badPath).toMatchObject({ ok: false, error: { code: 'invalid-path' } })
    const run = await commands.replace_text(null as unknown as never)
    expect(run).toMatchObject({ ok: false, error: { code: 'invalid-input' } })
    commands.dispose()
  })
})
