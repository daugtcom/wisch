import { describe, expect, it } from 'vitest'
import { MemoryWorkspace } from '../core/storage'
import { analyzeEditorSource } from './preview-source'
import { problemTarget } from './problems'

/** Analyses `source` as the editor does, in a workspace holding only `files`. */
async function analyze(source: string, path: string, files: Record<string, string> = {}) {
  const provider = new MemoryWorkspace(files).open()
  return analyzeEditorSource(provider, undefined, path, source)
}

describe('analyzeEditorSource diagnostic sources', () => {
  it('maps frontmatter parse errors to source lines', async () => {
    const { problems } = await analyze('---\ntitle: [\n---\nBody\n', 'a.md')
    expect(problems).toEqual([
      expect.objectContaining({ code: 'malformed-yaml', source: 'frontmatter', line: 3 }),
    ])
  })

  it('maps settings resolution failures to frontmatter fields and lines', async () => {
    const source = [
      '---',
      'profile: nope',
      'theme: nope',
      'layout: nope',
      'locale: not a locale',
      '---',
      'Body',
      '',
    ].join('\n')
    const { problems } = await analyze(source, 'a.md')

    expect(problems).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'missing-profile', source: 'settings', field: 'profile', line: 2 }),
      expect.objectContaining({ code: 'missing-theme', source: 'settings', field: 'theme', line: 3 }),
      expect.objectContaining({ code: 'missing-layout', source: 'settings', field: 'layout', line: 4 }),
      expect.objectContaining({ code: 'invalid-locale', source: 'settings', field: 'locale', line: 5 }),
    ]))
  })

  it('maps frontmatter validation failures to their field lines', async () => {
    const { problems } = await analyze('---\ntitle: T\ndate: nope\n---\nBody\n', 'a.md')
    expect(problems).toEqual([
      expect.objectContaining({ code: 'invalid-date', source: 'frontmatter', field: 'date', line: 3 }),
    ])
  })

  it('maps formula errors to their frontmatter line', async () => {
    const source = '---\ntitle: Offer\nsubtotal: 10\ntotal: =subtotal + missing_field\n---\nBody\n'
    const { problems } = await analyze(source, 'offer.md')
    expect(problems).toEqual([
      expect.objectContaining({
        code: 'formula-unknown-field',
        source: 'formula',
        field: 'total',
        line: 4,
      }),
    ])
  })

  it('maps blank and unknown placeholders to their source lines', async () => {
    const source = '---\ntitle: T\nclient:\n  name:\n---\nDear {{ client.name }} and {{ other }},\n'
    const { problems } = await analyze(source, 'a.md')
    expect(problems).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'blank-placeholder', source: 'placeholder', line: 6 }),
      expect.objectContaining({ code: 'unknown-placeholder', source: 'placeholder', line: 6 }),
    ]))
  })

  it('maps markdown broken references and invalid labels to source lines', async () => {
    const broken = await analyze('# Heading\n\nSee [](#missing).\n', 'a.md')
    expect(broken.problems).toEqual([
      expect.objectContaining({ code: 'broken-reference', source: 'markdown', line: 3 }),
    ])
    const label = await analyze('# Heading {#bad!}\n', 'a.md')
    expect(label.problems).toEqual([
      expect.objectContaining({ code: 'invalid-label', source: 'markdown', line: 1 }),
    ])
  })

  it('maps layout field errors to fields and keeps their document line', async () => {
    const source = [
      '---',
      'layout: invoice',
      'title: Offer',
      'recipient:',
      '  name: ""',
      'items: nope',
      'tax_rate: nope',
      '---',
      'Body',
      '',
    ].join('\n')
    const { problems } = await analyze(source, 'a.md')
    const missing = problems.find(problem => problem.code === 'missing-required-field' && problem.field === 'recipient.name')
    expect(missing).toMatchObject({ source: 'layout', field: 'recipient.name', line: 5 })
    expect(problemTarget(missing!)).toEqual({ kind: 'field', field: 'recipient.name' })
    const wrong = problems.find(problem => problem.code === 'wrong-field-type' && problem.field === 'items')
    expect(wrong).toMatchObject({ source: 'layout', field: 'items', line: 6 })
    expect(problemTarget(wrong!)).toEqual({ kind: 'field', field: 'items' })
  })

  it('maps layout declaration errors to the layout file, not the document', async () => {
    const { problems } = await analyze('---\nlayout: broken\n---\nBody\n', 'a.md', {
      'layouts/broken.typ': '// ---\n// fields:\n//   title: { type: nope }\n// ---\n#set page()\n',
    })
    expect(problems).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'invalid-layout-fields',
        source: 'layout',
        file: 'layouts/broken.typ',
        fileLine: 3,
      }),
    ]))
    const parseProblem = problems.find(problem => problem.code === 'invalid-layout-fields')!
    expect(parseProblem.line).toBeUndefined()
    expect(problemTarget(parseProblem)).toEqual({ kind: 'area', field: 'layout' })
  })

  it('maps theme schema errors to the theme file', async () => {
    const { problems } = await analyze('---\ntheme: acme\n---\nBody\n', 'a.md', {
      'themes/acme/theme.json': JSON.stringify({
        name: 'Acme',
        colors: { accent: 'red' },
        fonts: { body: 'Atkinson Hyperlegible', heading: 'Atkinson Hyperlegible' },
        sizes: { body: 11, small: 9, h1: 24, h2: 16, h3: 13 },
        spacing: { paragraph: 3, margin: { top: 22, right: 22, bottom: 22, left: 22 } },
      }),
    })
    const color = problems.find(problem => problem.code === 'invalid-color')
    expect(color).toMatchObject({
      source: 'theme',
      file: 'themes/acme/theme.json',
      field: 'colors.accent',
    })
    expect(problemTarget(color!)).toEqual({ kind: 'area', field: 'theme' })
  })

  it('maps missing document media to its line and missing theme assets to their file', async () => {
    const missing = await analyze('![logo](missing.png)\n', 'a.md')
    expect(missing.problems).toEqual([
      expect.objectContaining({ code: 'missing-media', source: 'media', line: 1 }),
    ])

    const theme = await analyze('---\ntheme: acme\n---\nBody\n', 'a.md', {
      'themes/acme/theme.json': JSON.stringify({
        name: 'Acme',
        logo: 'logo.svg',
        colors: { text: '#111111', accent: '#222222', muted: '#333333' },
        fonts: { body: 'Atkinson Hyperlegible', heading: 'Atkinson Hyperlegible' },
        sizes: { body: 11, small: 9, h1: 24, h2: 16, h3: 13 },
        spacing: { paragraph: 3, margin: { top: 22, right: 22, bottom: 22, left: 22 } },
      }),
    })
    const asset = theme.problems.find(problem => problem.code === 'missing-media')
    expect(asset).toMatchObject({ source: 'media', file: 'themes/acme/logo.svg' })
    expect(problemTarget(asset!)).toEqual({ kind: 'area', field: 'theme' })
  })

  it('maps invalid workspace settings to wisch.json', async () => {
    const { problems } = await analyze('Body\n', 'a.md', { 'wisch.json': '{ not json' })
    expect(problems).toEqual([
      expect.objectContaining({
        code: 'invalid-workspace-settings',
        source: 'workspace',
        file: 'wisch.json',
      }),
    ])
    expect(problemTarget(problems[0])).toEqual({ kind: 'area' })
  })
})
