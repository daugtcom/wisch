import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEngine } from './client'
import type { EngineInput } from './workspace'

type Call = { worker: FakeWorker; input: EngineInput; resolve: (value: unknown) => void; reject: (error: unknown) => void }

const calls: Call[] = []
const workers: FakeWorker[] = []

class FakeWorker extends EventTarget {
  terminated = false
  constructor() {
    super()
    workers.push(this)
  }
  terminate() { this.terminated = true }
}

// A terminated worker never answers, like a real one.
vi.mock('comlink', () => ({
  wrap: (worker: FakeWorker) => (input: EngineInput) => new Promise((resolve, reject) => {
    if (!worker.terminated) calls.push({ worker, input, resolve, reject })
  }),
}))

afterEach(() => {
  calls.length = 0
  workers.length = 0
  vi.unstubAllGlobals()
})

const input = (source: string) => ({ source }) as EngineInput
const sent = () => new Promise(resolve => setTimeout(resolve))

function setup() {
  vi.stubGlobal('Worker', FakeWorker)
  return createEngine()
}

describe('the engine client', () => {
  it('settles a waiting render after the running one trapped', async () => {
    const engine = setup()
    const first = engine.run(input('a'))
    const second = engine.run(input('b'))
    const failure = first.catch(String)
    await sent()
    calls[0].reject(new Error('unreachable'))
    await expect(failure).resolves.toContain('unreachable')
    await sent()

    const call = calls.find(one => one.input.source === 'b' && !one.worker.terminated)!
    call.resolve('done')
    await expect(second).resolves.toBe('done')
    expect(workers.map(worker => worker.terminated)).toEqual([true, false])
  })

  it('rejects the running render when the worker itself fails', async () => {
    const engine = setup()
    const first = engine.run(input('a'))
    const failure = first.catch(String)
    await sent()
    workers[0].dispatchEvent(Object.assign(new Event('error'), { message: 'script not found' }))
    await expect(failure).resolves.toContain('script not found')
    expect(workers[0].terminated).toBe(true)
  })

  it('keeps the worker after an engine problem', async () => {
    const engine = setup()
    const first = engine.run(input('a'))
    const failure = first.catch(error => error)
    await sent()
    calls[0].reject('unknown font')
    await expect(failure).resolves.toBe('unknown font')

    const second = engine.run(input('b'))
    await sent()
    calls[1].resolve('done')
    await expect(second).resolves.toBe('done')
    expect(workers).toHaveLength(1)
  })

  it('only sends the newest of the waiting renders', async () => {
    const engine = setup()
    const lane = {}
    const running = engine.run(input('a'), { lane, number: 1 })
    const stale = engine.run(input('b'), { lane, number: 2 })
    const kept = engine.run(input('export'))
    const other = engine.run(input('other'), { lane: {}, number: 1 })
    const newest = engine.run(input('c'), { lane, number: 3 })
    await expect(stale).rejects.toThrow('newer')

    for (const source of ['a', 'export', 'other', 'c']) {
      await sent()
      expect(calls.at(-1)!.input.source).toBe(source)
      calls.at(-1)!.resolve(source)
    }
    await expect(Promise.all([running, kept, other, newest])).resolves.toEqual(['a', 'export', 'other', 'c'])
  })

  it('allows a slow startup but gives up on an unresponsive render', async () => {
    vi.useFakeTimers()
    try {
      const engine = setup()
      const first = engine.run(input('a')).catch(String)
      await vi.advanceTimersByTimeAsync(299_000)
      expect(workers[0].terminated).toBe(false)
      workers[0].dispatchEvent(new MessageEvent('message', { data: { type: 'engine-ready' } }))
      await vi.advanceTimersByTimeAsync(59_000)
      expect(workers[0].terminated).toBe(false)

      await vi.advanceTimersByTimeAsync(2_000)

      await expect(first).resolves.toContain('stopped responding')
      expect(workers[0].terminated).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})
