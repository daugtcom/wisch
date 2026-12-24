import { expose, transfer } from 'comlink'
import init, { Engine } from 'virtual:wisch-rust-glue'
import { wasmSize, wasmUrls } from 'virtual:wisch-rust-wasm'
import { loadBundledFonts } from '../builtin-fonts'
import { fetchWasm } from '../wasm-parts'
import type { EngineInput, EngineOutput } from './preview'

let engine: Promise<Engine> | undefined

async function load() {
  const [fonts, wasm] = await Promise.all([
    loadBundledFonts(),
    fetchWasm(wasmUrls, wasmSize, percent => self.postMessage({ type: 'compiler-progress', percent })),
  ])
  await init({ module_or_path: wasm })
  return new Engine(fonts)
}

function loadEngine() {
  engine ??= load().catch(error => {
    engine = undefined
    throw error
  })
  return engine
}

export async function run({ paths, files, path, source, locale, today }: EngineInput): Promise<EngineOutput> {
  const current = await loadEngine()
  const started = performance.now()
  const output = current.run(paths, files, path, source, locale, today)
  const { missing, read, ...report } = JSON.parse(output.report)
  const pdf = output.pdf
  output.free()
  if (missing.length > 0) return { missing }
  const ms = performance.now() - started
  return transfer({ missing: [], read, report, pdf, ms }, pdf ? [pdf.buffer] : [])
}

expose(run)
