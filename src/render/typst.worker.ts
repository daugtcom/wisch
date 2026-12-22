import { createTypstCompiler, loadFonts, type TypstCompiler } from '@myriaddreamin/typst.ts'
import wasmUrl from '@myriaddreamin/typst-ts-web-compiler/wasm?url'
import { expose, transfer } from 'comlink'
import typstWasmPartUrls, { wasmSize } from 'virtual:wisch-typst-wasm'
import { loadBundledFonts } from './builtin-fonts'

let compiler: TypstCompiler | undefined
let activeFonts: Uint8Array[] = []
let queue: Promise<unknown> = Promise.resolve()
let wasmBytes: Promise<Uint8Array> | undefined

function loadTypstWasm() {
  wasmBytes ??= (async () => {
    // Production splits the compiler WASM into parts below the host's file
    // limit. They are same-origin, immutable assets, so the browser caches
    // them; concatenate the bytes before instantiating.
    // Streams expose decoded bytes, even when Content-Length is compressed.
    let loaded = 0
    let percent = -1
    const report = (count: number) => {
      loaded += count
      const next = Math.floor(100 * loaded / wasmSize)
      if (next === percent) return
      percent = next
      self.postMessage({ type: 'compiler-progress', percent })
    }
    report(0)
    const parts = await Promise.all(
      typstWasmPartUrls(wasmUrl).map(async url => {
        const response = await fetch(url)
        if (!response.ok) throw new Error(`Failed to fetch Typst compiler part ${url}: ${response.status}`)
        if (!response.body) throw new Error('Empty typesetter download')
        const stream = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            report(chunk.byteLength)
            controller.enqueue(chunk)
          },
        }))
        return new Uint8Array(await new Response(stream).arrayBuffer())
      }),
    )
    const bytes = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0))
    let offset = 0
    for (const part of parts) {
      bytes.set(part, offset)
      offset += part.byteLength
    }
    return bytes
  })().catch(error => {
    wasmBytes = undefined
    throw error
  })
  return wasmBytes
}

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
  // font set needs a fresh compiler. The bundled base families are always
  // loaded, Inter first as the fallback; extra fonts come from the workspace
  // as bytes and nothing is fetched remotely.
  if (!compiler || !sameFonts(fonts, activeFonts)) {
    const [bundled] = await Promise.all([loadBundledFonts(), loadTypstWasm()])
    const next = createTypstCompiler()
    await next.init({
      getModule: () => loadTypstWasm(),
      beforeBuild: [loadFonts([...bundled, ...fonts], { assets: false })],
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
