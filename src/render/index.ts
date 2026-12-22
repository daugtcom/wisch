import { wrap } from 'comlink'
import type { RenderTypst } from '../core/pipeline'
import type { compile as compileInWorker } from './typst.worker'

export function createRenderer(onProgress?: (percent: number) => void) {
  const worker = new Worker(new URL('./typst.worker.ts', import.meta.url), { type: 'module' })
  worker.addEventListener('message', ({ data }) => {
    if (data?.type === 'compiler-progress') onProgress?.(data.percent)
  })
  const compile = wrap<typeof compileInWorker>(worker)
  /** The pipeline's render function: compiles a Typst project in the worker. */
  const render: RenderTypst = project => compile(project.main, project.files, project.fonts)
  return {
    render,
    dispose: () => worker.terminate(),
  }
}
