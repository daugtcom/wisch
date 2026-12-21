import { createTypstCompiler, loadFonts } from '@myriaddreamin/typst.ts'
import wasm from '@myriaddreamin/typst-ts-web-compiler/wasm?url'
import { expose, transfer } from 'comlink'
import font from './fonts/AtkinsonHyperlegible-Regular.ttf?url'

const compiler = createTypstCompiler()
const ready = compiler.init({
  getModule: () => wasm,
  beforeBuild: [loadFonts([font], { assets: false })],
})

export async function compile(source: string, files: Record<string, Uint8Array>) {
  await ready
  compiler.resetShadow()
  for (const [path, bytes] of Object.entries(files)) {
    compiler.mapShadow(`/${path}`, bytes)
  }
  const mainFilePath = '/main.typ'
  compiler.addSource(mainFilePath, source)
  const { result, diagnostics } = await compiler.runWithWorld(
    { mainFilePath },
    async world => world.pdf({ diagnostics: 'unix' }),
  )
  if (!result) throw new Error(diagnostics?.join('\n') || 'Typst compilation failed')
  return transfer(result, [result.buffer])
}

expose(compile)
