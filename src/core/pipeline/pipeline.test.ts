import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createTypstCompiler, loadFonts } from '@myriaddreamin/typst.ts'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { MemoryWorkspace } from '../storage/memory'
import { EXAMPLE_PROFILE as PROFILE, SPEC_EXAMPLES as EXAMPLES } from './examples'
import { createWorkspaceIndex } from '../../core-wasm/workspace'
import {
  composeTypst,
  countPdfPages,
  renderDocument,
  typstValue,
  type LoadBuiltinFonts,
  type RenderTypst,
  type TypstProject,
} from './index'

const FAKE_PDF = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<< /Type /Pages /Kids [2 0 R 3 0 R] /Count 2 >>\nendobj\n')

async function setup(files: Record<string, string | Uint8Array> = {}) {
  const workspace = new MemoryWorkspace({ 'profiles/daugt.json': PROFILE, ...EXAMPLES, ...files })
  const provider = workspace.open()
  const index = await createWorkspaceIndex(provider)
  const projects: TypstProject[] = []
  const render = vi.fn<RenderTypst>(async project => {
    projects.push(project)
    return FAKE_PDF
  })
  const loadBuiltinFonts = vi.fn<LoadBuiltinFonts>(async () => [new Uint8Array([1, 2, 3])])
  return { provider, index, projects, render, loadBuiltinFonts }
}

const failingRender: RenderTypst = async () => { throw new Error('/main.typ:3:1: error: unknown variable: nope') }

const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes)

describe('render pipeline', () => {
  it.each(['', 'date: null\n', 'date: "   "\n'])('uses today for a draft with %j without changing the source', async date => {
    const source = `---\nlayout: dated\nlocale: en-GB\n${date}---\n{{ date }}; {{ currentDate }}; {{ date | date }}; {{ currentDate | date }}`
    const provider = new MemoryWorkspace({
      'draft.md': source,
      'layouts/dated.typ': '// ---\n// fields:\n//   date: { type: date, required: true }\n// ---\n#include "body.typ"',
    }).open()
    const result = await renderDocument({
      provider, path: 'draft.md', now: new Date(2028, 1, 29, 0, 15), mode: 'export', render: async () => FAKE_PDF,
    })
    if (!result.ok || !result.value.result.ok) throw new Error('Expected an exportable draft')
    const { analysis } = result.value
    expect(analysis.source).toBe(source)
    expect(analysis.data).not.toHaveProperty('currentDate')
    expect(analysis.markdown).toBe('2028-02-29; 2028-02-29; 29 February 2028; 29 February 2028')
    expect(result.value.result.typst.main).toContain('"date": "2028-02-29"')
    expect(result.value.result.typst.main).toContain('"currentDate": "2028-02-29"')
  })

  it('keeps an explicit letter date in the layout and placeholders on later days', async () => {
    const source = '---\nlayout: letter\ndate: 2026-12-19\n---\n{{ date }}; {{ currentDate | date }}'
    const result = await renderDocument({
      provider: new MemoryWorkspace().open(), path: 'letter.md', source, browserLocale: 'en-GB',
      now: new Date(2027, 0, 1), mode: 'preview', render: async () => FAKE_PDF,
    })
    if (!result.ok || !result.value.result.ok) throw new Error('Expected a letter preview')
    expect(result.value.analysis.markdown).toBe('2026-12-19; 19 December 2026')
    expect(result.value.result.typst.main).toContain('"date": "2026-12-19"')
    expect(result.value.result.typst.main).toContain('"currentDate": "2026-12-19"')
  })

  it('keeps an invalid explicit date and reports it while currentDate falls back to today', async () => {
    const result = await renderDocument({
      provider: new MemoryWorkspace().open(), path: 'bad.md', source: '---\ndate: nope\n---\n{{ date }}; {{ currentDate }}',
      now: new Date(2027, 0, 1), mode: 'export', render: async () => FAKE_PDF,
    })
    if (!result.ok) throw new Error('Expected analysis')
    expect(result.value.analysis.markdown).toBe('nope; 2027-01-01')
    expect(result.value.analysis.blocking).toContainEqual(expect.objectContaining({ code: 'invalid-date' }))
  })

  it.each(['letter', 'proposal', 'agreement', 'invoice'])('renders the %s example without blocking diagnostics', async name => {
    const { provider, index, render, loadBuiltinFonts, projects } = await setup()
    const rendered = await renderDocument({ provider, index, path: `${name}.md`, render, loadBuiltinFonts, mode: 'export' })
    expect(rendered.ok).toBe(true)
    if (!rendered.ok) return
    expect(rendered.value.diagnostics.filter(diagnostic => diagnostic.severity === 'error')).toEqual([])
    expect(rendered.value.canExport).toBe(true)
    expect(rendered.value.result).toMatchObject({ ok: true, pageCount: 2 })
    expect(render).toHaveBeenCalledOnce()
    const project = projects[0]
    expect(project.main).toContain('#include "body.typ"')
    expect(project.main).toContain('#let profile = ("name": "Daugt GmbH", "address": "Hauptstraße 1\\n1010 Wien", "theme": "classic",)')
    expect(project.main.indexOf('#let doc = (')).toBeLessThan(project.main.indexOf('// ---'))
    expect(text(project.files['body.typ'])).not.toContain('⟨')
    expect(project.fonts).toEqual([new Uint8Array([1, 2, 3])])
  })

  it('fills placeholders and uses the letter layout on the classic theme', async () => {
    const { provider, index, render, loadBuiltinFonts, projects } = await setup()
    await renderDocument({ provider, index, path: 'letter.md', render, loadBuiltinFonts, mode: 'export' })
    const [project] = projects
    expect(loadBuiltinFonts).toHaveBeenCalledWith('classic')
    expect(project.main).toContain('#set text(font: "Literata"')
    expect(project.main).toContain('doc.at("recipient", default: (:))')
    expect(project.main).toContain('"recipient": ("name": "Alex",)')
    expect(project.main).toContain('"locale": "en-GB"')
    expect(text(project.files['body.typ'])).toContain('Dear Alex,')
  })

  it('uses the workspace paper format for the rendered document', async () => {
    const { provider, index, render, projects } = await setup({ 'wisch.json': '{"paper":"letter"}' })
    await renderDocument({ provider, index, path: 'letter.md', render, mode: 'export' })
    expect(projects[0].main).toContain('#set page(paper: "us-letter",')
  })

  it('uses the modern theme fonts and fills signature placeholders for the proposal', async () => {
    const { provider, index, render, loadBuiltinFonts, projects } = await setup()
    await renderDocument({ provider, index, path: 'proposal.md', render, loadBuiltinFonts, mode: 'export' })
    expect(loadBuiltinFonts).toHaveBeenCalledWith('modern')
    expect(projects[0].main).toContain('#set text(font: "Manrope"')
    const body = text(projects[0].files['body.typ'])
    expect(body).toContain('#table(')
    expect(body).toContain('#wisch-signatures(((party: "Daugt GmbH", name: "Sam Novak", role: "Managing Director"), (party: "Orchard & Co."')
  })

  it('numbers agreement headings and resolves references', async () => {
    const { provider, index, render, projects } = await setup()
    await renderDocument({ provider, index, path: 'agreement.md', render, mode: 'export' })
    expect(projects[0].main).toContain('#set heading(numbering: ')
    const body = text(projects[0].files['body.typ'])
    expect(body).toContain('This agreement is made between Daugt GmbH')
    expect(body).toContain('Orchard & Co., 1 Orchard Lane, Bristol')
    expect(body).toContain('Confidentiality lasts 24 months.')
    expect(body).toContain('<confidentiality>')
    expect(projects[0].main).toContain('"counterparty": ("name": "Orchard & Co.", "address": "1 Orchard Lane, Bristol",)')
  })

  it('computes invoice formulas before filling the body and the layout', async () => {
    const { provider, index, render, projects } = await setup()
    const rendered = await renderDocument({ provider, index, path: 'invoice.md', render, mode: 'export' })
    expect(rendered.ok && rendered.value.analysis.computed).toMatchObject({ subtotal: 3699.5, tax: 739.9, total: 4439.4 })
    const main = projects[0].main
    expect(main).toContain('"subtotal": 3699.5, "tax": 739.9, "total": 4439.4,')
    expect(main).toContain('"items": (("description": "Website redesign", "quantity": 24, "unit_price": 150,), ')
    const body = text(projects[0].files['body.typ'])
    expect(body).toContain('Website redesign: 24')
    expect(body).toContain('4,439.40')
  })

  it('previews blank placeholders with markers but refuses to export them', async () => {
    const broken = '---\ntitle: Letter\nrecipient:\n  name:\n---\nDear {{ recipient.name }},\n\nSee [](#missing).\n'
    const { provider, index, render, projects } = await setup({ 'broken.md': broken })

    const preview = await renderDocument({ provider, index, path: 'broken.md', render, mode: 'preview' })
    expect(preview.ok && preview.value.result.ok).toBe(true)
    expect(preview.ok && preview.value.canExport).toBe(false)
    expect(text(projects[0].files['body.typ'])).toContain('⟨recipient.name⟩')

    const exported = await renderDocument({ provider, index, path: 'broken.md', render, mode: 'export' })
    expect(render).toHaveBeenCalledOnce()
    expect(exported.ok && exported.value.result).toMatchObject({
      ok: false,
      code: 'blocked',
      blocking: [
        expect.objectContaining({ code: 'blank-placeholder' }),
        expect.objectContaining({ code: 'broken-reference' }),
      ],
    })
  })

  it('renders unsaved source instead of the saved file', async () => {
    const { provider, index, render, projects } = await setup()
    await renderDocument({
      provider, index, path: 'letter.md', render, mode: 'preview',
      source: EXAMPLES['letter.md'].replace('name: Alex', 'name: Robin'),
    })
    expect(text(projects[0].files['body.typ'])).toContain('Dear Robin,')
  })

  it('prefers a workspace layout over the built-in layout with the same id', async () => {
    const custom = '// ---\n// fields:\n//   reference: { type: string, required: true }\n// ---\n#text[Custom] #include "body.typ"\n'
    const { provider, index, render, projects } = await setup({ 'layouts/letter.typ': custom })
    const rendered = await renderDocument({ provider, index, path: 'letter.md', render, mode: 'preview' })
    expect(projects[0].main).toContain('#text[Custom]')
    expect(rendered.ok && rendered.value.diagnostics).toEqual([
      expect.objectContaining({ code: 'missing-required-field', location: { field: 'reference' } }),
    ])
  })

  it('blocks a missing layout but still previews with the plain layout', async () => {
    const { provider, index, render, projects } = await setup({ 'doc.md': '---\nlayout: nope\n---\nHello\n' })
    const rendered = await renderDocument({ provider, index, path: 'doc.md', render, mode: 'preview' })
    expect(rendered.ok && rendered.value.canExport).toBe(false)
    expect(projects[0].main.endsWith('#include "body.typ"\n')).toBe(true)
  })

  it('maps workspace media and theme assets into the project', async () => {
    const png = new Uint8Array([137, 80, 78, 71])
    const font = new Uint8Array([0, 1, 0, 0])
    const theme = JSON.stringify({ name: 'Brand', logo: 'logo.svg', fonts: { body: 'Brand Sans', files: ['Brand.ttf'] } })
    const { provider, index, render, loadBuiltinFonts, projects } = await setup({
      'bids/offer.md': '---\ntheme: brand\n---\n![Plan](site%20plan.png)\n',
      'bids/site plan.png': png,
      'themes/brand/theme.json': theme,
      'themes/brand/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
      'themes/brand/Brand.ttf': font,
    })
    const rendered = await renderDocument({ provider, index, path: 'bids/offer.md', render, loadBuiltinFonts, mode: 'export' })
    expect(rendered.ok && rendered.value.canExport).toBe(true)
    const [project] = projects
    expect(loadBuiltinFonts).not.toHaveBeenCalled()
    expect(project.fonts).toEqual([font])
    expect(project.files['media/bids/site plan.png']).toEqual(png)
    expect(text(project.files['body.typ'])).toContain('#image("media/bids/site plan.png"')
    expect(project.main).toContain('logo: "/theme/logo.svg"')
    expect(project.main).toContain('#set text(font: "Brand Sans"')
  })

  it('reports Typst failures without throwing', async () => {
    const { provider, index } = await setup()
    const rendered = await renderDocument({ provider, index, path: 'letter.md', render: failingRender, mode: 'preview' })
    expect(rendered.ok && rendered.value.result).toMatchObject({ ok: false, code: 'render-failed', message: expect.stringContaining('unknown variable') })
  })
})

describe('composeTypst helpers', () => {
  it('converts frontmatter values to Typst literals', () => {
    expect(typstValue({ a: [1, null], b: [], c: {}, d: null, e: 'x"y', f: true, g: 1e21, h: Number.NaN, i: ' ' }))
      .toBe('("a": (1, none,), "b": (), "c": (:), "e": "x\\"y", "f": true, "g": 1e21, "h": none,)')
    expect(typstValue(new Date('2026-12-21T00:00:00Z'))).toBe('"2026-12-21"')
  })

  it('counts PDF pages from the page tree', () => {
    expect(countPdfPages(FAKE_PDF)).toBe(2)
    expect(countPdfPages(new TextEncoder().encode('<< /Type /Page >> << /Type /Page >>'))).toBe(2)
  })

  it('composes without a renderer or fonts', async () => {
    const { provider, index } = await setup()
    const { analyzeDocument } = await import('../agent-commands/analyze')
    const analysis = await analyzeDocument(provider, index, 'letter.md')
    if (!analysis.ok) throw new Error('analysis failed')
    const project = await composeTypst(analysis.value)
    expect(project.fonts).toEqual([])
    expect(Object.keys(project.files)).toEqual(['body.typ'])
    expect(text(project.files['body.typ'])).toMatch(/^#let wisch-signatures\(signers\)/)
  })
})

const require = createRequire(import.meta.url)
const compiler = createTypstCompiler()

beforeAll(async () => {
  const wasm = readFileSync(require.resolve('@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm'))
  const fonts = ['Inter-Regular.ttf', 'Inter-Bold.ttf', 'Literata-Regular.ttf', 'Literata-Bold.ttf', 'Manrope-Regular.ttf', 'Manrope-Bold.ttf']
    .map(name => new Uint8Array(readFileSync(`src/render/fonts/${name}`)))
  await compiler.init({ getModule: () => wasm, beforeBuild: [loadFonts(fonts, { assets: false })] })
})

// The same contract as the browser worker: shadow files, then /main.typ.
const compileTypst: RenderTypst = async project => {
  compiler.resetShadow()
  for (const [path, bytes] of Object.entries(project.files)) compiler.mapShadow(`/${path}`, bytes)
  compiler.addSource('/main.typ', project.main)
  const { result, diagnostics } = await compiler.runWithWorld({ mainFilePath: '/main.typ' }, world => world.pdf({ diagnostics: 'unix' }))
  if (!result) throw new Error(diagnostics?.join('\n') || 'Typst compilation failed')
  return result
}

async function pdfText(pdf: Uint8Array) {
  const task = getDocument({ data: pdf.slice(), useSystemFonts: false })
  const document = await task.promise
  const pages: string[] = []
  for (let number = 1; number <= document.numPages; number++) {
    const page = await (await document.getPage(number)).getTextContent()
    pages.push(page.items.map(item => ('str' in item ? item.str : '')).join(' '))
  }
  const count = document.numPages
  await task.destroy()
  return { count, text: pages.join(' ').replace(/\s+/g, ' ') }
}

const noFonts: LoadBuiltinFonts = async () => [new Uint8Array([0])]

describe('render pipeline with Typst', () => {
  it.each([
    ['letter', ['Daugt GmbH', 'Alex', 'Dear Alex,']],
    ['proposal', ['Offer – website relaunch', 'Orchard & Co.', 'Content review', 'Sam Novak']],
    ['agreement', ['Mutual NDA', 'This agreement is made between Daugt GmbH', 'Confidentiality lasts 24 months.', 'Section 1']],
    ['invoice', ['Website redesign', '4,439.40', 'Orchard & Co.']],
  ])('exports the %s example to a PDF', async (name, expected) => {
    const workspace = new MemoryWorkspace({ 'profiles/daugt.json': PROFILE, ...EXAMPLES })
    const provider = workspace.open()
    const rendered = await renderDocument({ provider, path: `${name}.md`, render: compileTypst, loadBuiltinFonts: noFonts, mode: 'export' })
    if (!rendered.ok || !rendered.value.result.ok) throw new Error(JSON.stringify(rendered.ok ? rendered.value.result : rendered.error))
    const { pdf, pageCount } = rendered.value.result
    const { count, text: content } = await pdfText(pdf)
    expect(pageCount).toBe(count)
    for (const part of expected) expect(content).toContain(part)
    expect(content).not.toContain('⟨')
  })
})

// Mirrors the Typst worker: every bundled base family, then the project's
// workspace fonts, with one compiler per font set.
const BUNDLED = ['Inter-Regular.ttf', 'Inter-Bold.ttf', 'Literata-Regular.ttf', 'Literata-Bold.ttf', 'Manrope-Regular.ttf', 'Manrope-Bold.ttf']
  .map(name => new Uint8Array(readFileSync(`src/render/fonts/${name}`)))
const warnings: string[] = []
const workerRender: RenderTypst = async project => {
  const wasm = readFileSync(require.resolve('@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm'))
  const worker = createTypstCompiler()
  await worker.init({ getModule: () => wasm, beforeBuild: [loadFonts([...BUNDLED, ...project.fonts], { assets: false })] })
  for (const [path, bytes] of Object.entries(project.files)) worker.mapShadow(`/${path}`, bytes)
  worker.addSource('/main.typ', project.main)
  const { result, diagnostics } = await worker.runWithWorld({ mainFilePath: '/main.typ' }, world => world.pdf({ diagnostics: 'unix' }))
  warnings.push(...(diagnostics ?? []).map(String))
  if (!result) throw new Error(diagnostics?.join('\n') || 'Typst compilation failed')
  return result
}

/** PostScript names of the fonts embedded in a PDF, without subset prefixes. */
function embeddedFonts(pdf: Uint8Array) {
  const text = new TextDecoder('latin1').decode(pdf)
  return [...new Set([...text.matchAll(/\/BaseFont\s*\/(?:[A-Z]{6}\+)?([\w-]+)/g)].map(match => match[1]))].sort()
}

async function renderThemed(fonts: Record<string, unknown>, files: Record<string, Uint8Array> = {}) {
  warnings.length = 0
  const workspace = new MemoryWorkspace({
    'doc.md': '---\ntheme: brand\n---\n# Heading\n\nBody text with **bold** words.\n',
    'themes/brand/theme.json': JSON.stringify({ name: 'Brand', fonts }),
    ...files,
  })
  const rendered = await renderDocument({
    provider: workspace.open(),
    path: 'doc.md',
    render: workerRender,
    loadBuiltinFonts: async () => [],
    mode: 'export',
  })
  if (!rendered.ok || !rendered.value.result.ok) throw new Error(JSON.stringify(rendered.ok ? rendered.value.result : rendered.error))
  return embeddedFonts(rendered.value.result.pdf)
}

describe('theme fonts through the Typst worker contract', () => {
  it.each([
    ['Inter', 'Inter'],
    ['Literata', 'Literata'],
    ['Manrope', 'Manrope'],
  ])('renders a workspace theme set in bundled %s without font warnings', async (family, postscript) => {
    const fonts = await renderThemed({ body: family, heading: family })
    expect(warnings.filter(warning => /font/i.test(warning))).toEqual([])
    expect(fonts.length).toBeGreaterThan(0)
    expect(fonts.every(name => name.startsWith(`${postscript}-`))).toBe(true)
  }, 60_000)

  it('changes the embedded fonts when the body and heading families change', async () => {
    const serif = await renderThemed({ body: 'Literata', heading: 'Literata' })
    const mixed = await renderThemed({ body: 'Manrope', heading: 'Inter' })
    expect(serif.some(name => name.startsWith('Literata'))).toBe(true)
    expect(mixed.some(name => name.startsWith('Literata'))).toBe(false)
    expect(mixed.some(name => name.startsWith('Manrope'))).toBe(true)
    expect(mixed.some(name => name.startsWith('Inter'))).toBe(true)
  }, 60_000)

  it('falls back to Inter for the default theme fonts', async () => {
    const fonts = await renderThemed({})
    expect(fonts.length).toBeGreaterThan(0)
    expect(fonts.every(name => name.startsWith('Inter-'))).toBe(true)
  }, 60_000)

  it('renders a legacy family that is no longer bundled with the Inter fallback', async () => {
    const fonts = await renderThemed({ body: 'Atkinson Hyperlegible', heading: 'Atkinson Hyperlegible' })
    expect(fonts.length).toBeGreaterThan(0)
    expect(fonts.every(name => name.startsWith('Inter-'))).toBe(true)
  }, 60_000)

  it('still uses uploaded theme font files', async () => {
    const liberation = new Uint8Array(readFileSync(require.resolve('pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf')))
    const fonts = await renderThemed(
      { body: 'Liberation Sans', heading: 'Liberation Sans', files: ['fonts/LiberationSans-Regular.ttf'] },
      { 'themes/brand/fonts/LiberationSans-Regular.ttf': liberation },
    )
    expect(fonts).toContain('LiberationSans')
  }, 60_000)
})
