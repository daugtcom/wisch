/**
 * The native Typst engine behind `wisch ui`, reached over `POST /api/engine/run`.
 *
 * The server loads the bundled fonts once and keeps the engine; this client
 * keeps the same one-at-a-time queue and ticket supersede rules as the worker
 * client, so a waiting preview is dropped when a newer one arrives.
 */
import { localToken } from '../../storage/local-ui'
import type { Engine, EngineInput, EngineOutput, EngineReport, Ticket } from './workspace'

function encodeBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary)
}

function decodeBase64(text: string): Uint8Array {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}

interface Job {
  input: EngineInput
  ticket?: Ticket
  resolve(output: EngineOutput): void
  reject(error: unknown): void
}

interface Answer {
  ok?: boolean
  error?: string
  missing?: string[]
  report?: Record<string, unknown>
  pdf?: string | null
}

const superseded = () => new Error('A newer render replaced this one.')

export function createEngine(onReadyChange?: (ready: boolean) => void): Engine {
  let queue: Job[] = []
  let busy = false

  // There is nothing to download in `wisch ui`: the local server has the engine.
  queueMicrotask(() => onReadyChange?.(true))

  async function runJob(input: EngineInput): Promise<EngineOutput> {
    const started = performance.now()
    const files: Record<string, string | null> = {}
    for (const [path, bytes] of input.files) {
      files[path] = bytes === null ? null : encodeBase64(bytes)
    }
    const body = JSON.stringify({
      paths: input.paths,
      files,
      path: input.path,
      source: input.source,
      locale: input.locale,
      today: input.today,
      render: input.render,
    })
    let response: Response
    try {
      response = await fetch('/api/engine/run', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localToken()}`,
        },
        body,
      })
    } catch {
      throw new Error('The local engine could not be reached.')
    }
    const answer = await response.json().catch(() => null) as Answer | null
    if (!answer) throw new Error(`The local engine answered ${response.status}.`)
    if (answer.ok === false || answer.error !== undefined) {
      // The engine reports problems as strings, like the worker client.
      throw answer.error ?? 'The PDF engine reported a problem.'
    }
    const missing = answer.missing ?? []
    if (missing.length > 0 && answer.report === undefined) return { missing }
    const full = answer.report ?? {}
    const { missing: _missing, read, lineMap, ...rest } = full
    const report = { ...rest, lineMap } as unknown as EngineReport
    const ms = performance.now() - started
    return {
      missing: [],
      read: Array.isArray(read) ? read as string[] : [],
      report,
      ...(answer.pdf ? { pdf: decodeBase64(answer.pdf) } : {}),
      ms,
    }
  }

  async function next() {
    const job = busy ? undefined : queue.shift()
    if (!job) return
    busy = true
    try {
      job.resolve(await runJob(job.input))
    } catch (error) {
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
