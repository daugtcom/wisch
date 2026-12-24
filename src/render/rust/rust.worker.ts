import { expose, transfer } from 'comlink'
import init, { Engine } from 'virtual:wisch-rust-glue'
import { loadBundledFonts } from '../builtin-fonts'
import type { EngineInput, EngineOutput } from './preview'

let engine: Promise<Engine> | undefined

async function load() {
  const [fonts] = await Promise.all([loadBundledFonts(), init()])
  return new Engine(fonts)
}

function loadEngine() {
  engine ??= load().catch(error => {
    engine = undefined
    throw error
  })
  return engine
}

export async function run({ files, path, source, locale, today }: EngineInput): Promise<EngineOutput> {
  const current = await loadEngine()
  const checking = performance.now()
  const check: { canExport: boolean } = JSON.parse(current.check(files, path, source, locale, today))
  const rendering = performance.now()
  const pdf = current.render(files, path, source, locale, today)
  const done = performance.now()
  return transfer(
    { pdf, canExport: check.canExport, checkMs: rendering - checking, renderMs: done - rendering },
    [pdf.buffer],
  )
}

expose(run)
