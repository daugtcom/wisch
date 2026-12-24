import { wrap, type Remote } from 'comlink'
import type { RustEngine } from './preview'
import type { run as runInWorker } from './rust.worker'

/** The Rust engine in its own worker, so typesetting never blocks typing. */
export function createRustEngine(): RustEngine {
  let current: { worker: Worker; run: Remote<typeof runInWorker> } | undefined

  // Wrap each worker once: when Comlink's proxy is garbage-collected it tells
  // the worker to stop listening, which would silence every later proxy.
  function start() {
    if (!current) {
      const worker = new Worker(new URL('./rust.worker.ts', import.meta.url), { type: 'module' })
      current = { worker, run: wrap<typeof runInWorker>(worker) }
    }
    return current
  }

  return {
    async run(input) {
      try {
        return await start().run(input)
      } catch (error) {
        // The engine reports problems as strings. An Error means the module
        // failed to load or trapped, so the next run needs a fresh one.
        if (typeof error !== 'string') {
          current?.worker.terminate()
          current = undefined
        }
        throw error
      }
    },
  }
}
