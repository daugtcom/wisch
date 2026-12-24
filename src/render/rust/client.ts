import { wrap } from 'comlink'
import type { EngineInput, EngineOutput, RustEngine } from './preview'
import type { run as runInWorker } from './rust.worker'

/** A running worker. `failed` rejects when the worker itself breaks. */
interface Running {
  worker: Worker
  run(input: EngineInput): Promise<EngineOutput>
  failed: Promise<never>
}

interface Job {
  input: EngineInput
  ticket?: number
  resolve(output: EngineOutput): void
  reject(error: unknown): void
}

const superseded = () => new Error('A newer render replaced this one.')

/**
 * The Rust engine in its own worker, so typesetting never blocks typing. Jobs
 * are sent one at a time: a worker that traps only takes its own job with it,
 * and the waiting ones start on a fresh worker.
 */
export function createRustEngine(onProgress?: (percent: number) => void): RustEngine {
  let current: Running | undefined
  let queue: Job[] = []
  let busy = false

  function stop(running: Running) {
    running.worker.terminate()
    if (current === running) current = undefined
  }

  // Wrap each worker once: when Comlink's proxy is garbage-collected it tells
  // the worker to stop listening, which would silence every later proxy.
  function start(): Running {
    const worker = new Worker(new URL('./rust.worker.ts', import.meta.url), { type: 'module' })
    let fail: (error: Error) => void = () => {}
    const failed = new Promise<never>((_, reject) => { fail = reject })
    // Without a waiting job nobody listens; stopping the worker is enough.
    failed.catch(() => {})
    const running: Running = { worker, run: wrap<typeof runInWorker>(worker), failed }
    worker.addEventListener('error', event => {
      stop(running)
      fail(new Error(event.message || 'The PDF engine could not be started.'))
    })
    worker.addEventListener('message', ({ data }) => {
      if (data?.type === 'compiler-progress') onProgress?.(data.percent)
    })
    return running
  }

  async function next() {
    const job = busy ? undefined : queue.shift()
    if (!job) return
    busy = true
    let running: Running | undefined
    try {
      running = current ??= start()
      job.resolve(await Promise.race([running.run(job.input), running.failed]))
    } catch (error) {
      // The engine reports problems as strings. An Error means the module
      // failed to load or trapped, so this worker cannot be used again.
      if (running && typeof error !== 'string') stop(running)
      job.reject(error)
    } finally {
      busy = false
      void next()
    }
  }

  /** Whether `job` should run, dropping the waiting job it replaces. */
  function replaces({ ticket }: Job) {
    if (ticket === undefined) return true
    const waiting = queue.find(job => job.ticket !== undefined)
    if (!waiting) return true
    if (waiting.ticket! > ticket) return false
    queue = queue.filter(job => job !== waiting)
    waiting.reject(superseded())
    return true
  }

  return {
    run: (input, ticket) => new Promise((resolve, reject) => {
      const job = { input, ticket, resolve, reject }
      if (!replaces(job)) return reject(superseded())
      queue.push(job)
      void next()
    }),
  }
}
