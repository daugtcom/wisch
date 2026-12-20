import { wrap } from 'comlink'
import type { compile } from './typst.worker'

export function createRenderer() {
  const worker = new Worker(new URL('./typst.worker.ts', import.meta.url), { type: 'module' })
  const renderPdf = wrap<typeof compile>(worker)
  return { renderPdf, dispose: () => worker.terminate() }
}
