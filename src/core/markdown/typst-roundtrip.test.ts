import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createTypstCompiler, loadFonts } from '@myriaddreamin/typst.ts'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { expect, it } from 'vitest'
import { markdownToTypst } from './index'

const require = createRequire(import.meta.url)

// Compiles converted Markdown with the real Typst compiler and reads the PDF text back,
// so escaping bugs that only Typst would reveal (comments, smart dashes) are caught.
it('prints prose literally through the real typst compiler', async () => {
  const wasm = readFileSync(require.resolve('@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm'))
  const font = new Uint8Array(readFileSync('src/render/fonts/AtkinsonHyperlegible-Regular.ttf'))
  const compiler = createTypstCompiler()
  await compiler.init({ getModule: () => wasm, beforeBuild: [loadFonts([font], { assets: false })] })

  const lines = [
    'a // b c',
    'x /* y */ z',
    'one -- two --- three ... four',
    '$100 #tag user@example.com <tag> [x] ~nbsp \\\\ back',
    '= not a heading',
  ]
  compiler.addSource('/main.typ', '#set page(width: 20cm, height: auto)\n' + markdownToTypst(lines.join('\n\n')).typst)
  const { result, diagnostics } = await compiler.runWithWorld({ mainFilePath: '/main.typ' }, world => world.pdf({ diagnostics: 'unix' }))
  expect(diagnostics ?? []).toEqual([])

  const page = await (await getDocument({ data: result!, useSystemFonts: false }).promise).getPage(1)
  const text = (await page.getTextContent()).items.map(item => ('str' in item ? item.str : '')).join(' ').replace(/\s+/g, ' ')
  for (const line of ['a // b c', 'x /* y */ z', 'one -- two --- three ... four', '$100 #tag user@example.com <tag> [x] ~nbsp \\ back', '= not a heading']) {
    expect(text).toContain(line)
  }
}, 60_000)
