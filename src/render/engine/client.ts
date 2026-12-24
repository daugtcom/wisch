import { wrap } from 'comlink'
import type { run as runInWorker } from './engine.worker'
import type { Engine, EngineInput, EngineOutput, Ticket } from './workspace'

/** A running worker. `failed` rejects when the worker itself breaks. */
interface Running {
  worker: Worker
  run(input: EngineInput): Promise<EngineOutput>
  failed: Promise<never>
  /** Gives up on the current job after a while without progress. */
  alive(): void
}

interface Job {
  input: EngineInput
  ticket?: Ticket
  resolve(output: EngineOutput): void
  reject(error: unknown): void
}

/** How long a job may go without progress: downloading reports it, typesetting does not. */
const IDLE_MS = 60_000

const superseded = () => new Error('A newer render replaced this one.')

/**
 * The Rust engine in its own worker, so typesetting never blocks typing. Jobs
 * are sent one at a time: a worker that traps only takes its own job with it,
 * and the waiting ones start on a fresh worker.
 */
export function createEngine(onProgress?: (percent: number) => void): Engine {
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
    const worker = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' })
    let fail: (error: Error) => void = () => {}
    const failed = new Promise<never>((_, reject) => { fail = reject })
    // Without a waiting job nobody listens; stopping the worker is enough.
    failed.catch(() => {})
    let timer: ReturnType<typeof setTimeout> | undefined
    const alive = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        stop(running)
        fail(new Error('The PDF engine stopped responding.'))
      }, IDLE_MS)
    }
    const call = wrap<typeof runInWorker>(worker)
    const running: Running = {
      worker,
      run: input => {
        alive()
        return call(input).finally(() => clearTimeout(timer))
      },
      failed,
      alive,
    }
    worker.addEventListener('error', event => {
      clearTimeout(timer)
      stop(running)
      fail(new Error(event.message || 'The PDF engine could not be started.'))
    })
    worker.addEventListener('message', ({ data }) => {
      if (data?.type !== 'engine-progress') return
      running.alive()
      onProgress?.(data.percent)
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
    if (!ticket) return true
    const waiting = queue.find(job => job.ticket?.lane === ticket.lane)
    if (!waiting) return true
    if (waiting.ticket!.number > ticket.number) return false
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
