import { createTypstCompiler, loadFonts, type TypstCompiler } from '@myriaddreamin/typst.ts'
import wasm from '@myriaddreamin/typst-ts-web-compiler/wasm?url'
import { expose, transfer } from 'comlink'
import font from './fonts/AtkinsonHyperlegible-Regular.ttf?url'

let compiler: TypstCompiler | undefined
let activeFonts: Uint8Array[] = []
let queue: Promise<unknown> = Promise.resolve()

function sameFonts(a: readonly Uint8Array[], b: readonly Uint8Array[]) {
  if (a.length !== b.length) return false
  return a.every((font, index) => {
    const other = b[index]
    if (font === other) return true
    if (font.byteLength !== other.byteLength) return false
    for (let i = 0; i < font.byteLength; i++) {
      if (font[i] !== other[i]) return false
    }
    return true
  })
}

async function getCompiler(fonts: Uint8Array[]) {
  // typst.ts loads fonts only while init builds its font resolver, so a changed
  // font set needs a fresh compiler. The bundled font is always loaded; extra
  // fonts come from the workspace as bytes and nothing is fetched remotely.
  if (!compiler || !sameFonts(fonts, activeFonts)) {
    const next = createTypstCompiler()
    await next.init({
      getModule: () => wasm,
      beforeBuild: [loadFonts([font, ...fonts], { assets: false })],
    })
    compiler = next
    activeFonts = fonts
  }
  return compiler
}

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task, task)
  queue = result.then(() => undefined, () => undefined)
  return result
}

export function compile(source: string, files: Record<string, Uint8Array>, fonts: Uint8Array[] = []) {
  return enqueue(async () => {
    const current = await getCompiler(fonts)
    current.resetShadow()
    for (const [path, bytes] of Object.entries(files)) {
      current.mapShadow(`/${path}`, bytes)
    }
    const mainFilePath = '/main.typ'
    current.addSource(mainFilePath, source)
    const { result, diagnostics } = await current.runWithWorld(
      { mainFilePath },
      async world => world.pdf({ diagnostics: 'unix' }),
    )
    if (!result) throw new Error(diagnostics?.join('\n') || 'Typst compilation failed')
    return transfer(result, [result.buffer])
  })
}

expose(compile)
