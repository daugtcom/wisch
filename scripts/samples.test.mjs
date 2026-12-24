import { expect, test } from 'vitest'
import { writeFileSync, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createTypstCompiler, loadFonts } from '@myriaddreamin/typst.ts'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { MemoryWorkspace } from '../src/core/storage/memory'
import { renderDocument } from '../src/core/pipeline'
import { EXAMPLE_PROFILE, SPEC_EXAMPLES } from '../src/core/pipeline/examples'
import { fillPlaceholders } from '../src/core/placeholders'
import { BUILTIN_DOCUMENT_LANGUAGES } from '../src/app/document-languages'
import { AGENT_COMMAND_SCHEMAS } from '../src/core/agent-commands'

test('locale matrix', () => {
  for (const { tag: locale } of BUILTIN_DOCUMENT_LANGUAGES) {
    const filled = fillPlaceholders('{{ n | money }}; {{ n | number }}; {{ day | date }}', {
      locale, profile: null, currency: 'EUR', data: { n: 1234.56, day: '2026-12-21' },
    }, { mode: 'preview' })
    expect(filled.diagnostics, locale).toEqual([])
  }
})

test('reference documents', async () => {
  const compiler = createTypstCompiler()
  const wasm = readFileSync(createRequire(import.meta.url).resolve('@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm'))
  const fonts = ['Inter', 'Literata', 'Manrope'].flatMap(family => ['Regular', 'Bold'].map(weight =>
    new Uint8Array(readFileSync(`src/render/fonts/${family}-${weight}.ttf`))))
  await compiler.init({ getModule: () => wasm, beforeBuild: [loadFonts(fonts, { assets: false })] })
  const samples = []
  // Longer documents with several pages, tables, lists, footnotes and signatures.
  const long = Object.fromEntries(readdirSync('scripts/samples').toSorted()
    .map(file => [file, readFileSync(`scripts/samples/${file}`, 'utf8')]))
  for (const [path, source] of Object.entries({ ...SPEC_EXAMPLES, 'plain.md': '# A note\n\nHello.', ...long })) {
    const provider = new MemoryWorkspace({ 'profiles/daugt.json': EXAMPLE_PROFILE, [path]: source }).open()
    const rendered = await renderDocument({ provider, path, mode: 'export', browserLocale: 'en-GB',
      render: async ({ files, main }) => {
        compiler.resetShadow()
        for (const [file, bytes] of Object.entries(files)) compiler.mapShadow('/' + file, bytes)
        compiler.addSource('/main.typ', main)
        return (await compiler.runWithWorld({ mainFilePath: '/main.typ' }, world => world.pdf({ diagnostics: 'unix' }))).result
      },
    })
    const { analysis, result } = rendered.value
    expect(result.ok, path).toBe(true)
    const task = getDocument({ data: result.pdf.slice(), useSystemFonts: false })
    const doc = await task.promise
    const pages = []
    for (let i = 1; i <= doc.numPages; i++) {
      const content = await (await doc.getPage(i)).getTextContent()
      pages.push(content.items.map(item => item.str ?? '').join(' ').replace(/\s+/g, ' '))
    }
    await task.destroy()
    samples.push({ path, source, profile: JSON.parse(EXAMPLE_PROFILE), pages, settings: analysis.settings,
      diagnostics: analysis.diagnostics, main: result.typst.main, body: new TextDecoder().decode(result.typst.files['body.typ']) })
  }
  writeFileSync('fixtures/core/samples.json', JSON.stringify(samples, null, 2) + '\n')
})

// The Rust agent commands must offer exactly these tools and schemas.
test('agent tool schemas', () => {
  expect(AGENT_COMMAND_SCHEMAS).toHaveLength(12)
  writeFileSync('fixtures/core/agent-schemas.json', JSON.stringify(AGENT_COMMAND_SCHEMAS, null, 2) + '\n')
})
