import { wrap } from 'comlink'
import type { compile as compileInWorker } from './typst.worker'

export function createRenderer() {
  const worker = new Worker(new URL('./typst.worker.ts', import.meta.url), { type: 'module' })
  const compile = wrap<typeof compileInWorker>(worker)
  return {
    /** `fonts` are extra font files from the workspace; the bundled font is always available. */
    renderPdf: (source: string, files: Record<string, Uint8Array>, fonts: Uint8Array[] = []) =>
      compile(source, files, fonts),
    dispose: () => worker.terminate(),
  }
}
