import { expose, transfer } from 'comlink'
import init, { Engine } from 'virtual:wisch-engine-glue'
import wasmUrl from 'virtual:wisch-engine-wasm'
import { loadBundledFonts } from '../builtin-fonts'
import type { EngineInput, EngineOutput } from './workspace'

let engine: Promise<Engine> | undefined

async function load() {
  const [fonts] = await Promise.all([
    loadBundledFonts(),
    init({ module_or_path: wasmUrl }),
  ])
  const loaded = new Engine(fonts)
  self.postMessage({ type: 'engine-ready' })
  return loaded
}

function loadEngine() {
  engine ??= load().catch(error => {
    engine = undefined
    throw new Error(`The PDF engine could not be loaded: ${error instanceof Error ? error.message : String(error)}`)
  })
  return engine
}

export async function run({ paths, files, path, source, locale, today, render }: EngineInput): Promise<EngineOutput> {
  const current = await loadEngine()
  const started = performance.now()
  const output = current.run(paths, files, path, source, locale, today, render)
  const { missing, read, lineMap, ...report } = JSON.parse(output.report)
  const pdf = output.pdf
  output.free()
  if (missing.length > 0) return { missing }
  const lines = new Map(Object.entries<number>(lineMap).map(([line, from]) => [Number(line), from]))
  const ms = performance.now() - started
  return transfer({ missing: [], read, report: { ...report, lineMap: lines }, pdf, ms }, pdf ? [pdf.buffer] : [])
}

expose(run)
