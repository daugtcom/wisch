import { localDateString } from '../../core/date'
import type { Diagnostic } from '../../core/diagnostics'
import type { StorageProvider } from '../../core/storage/provider'

export interface EngineInput {
  /** Every file of the workspace, to find profiles, themes and layouts. */
  paths: string[]
  /** Files the engine asked for; `null` for one that does not exist. */
  files: Map<string, Uint8Array | null>
  path: string
  source: string
  locale: string
  /** The user's local day as `YYYY-MM-DD`; the engine has no clock. */
  today: string
}

/** What the engine found out about a document. */
export interface EngineReport {
  diagnostics: Diagnostic[]
  /** The diagnostics that block export. */
  blocking: Diagnostic[]
  canExport: boolean
  settings: { theme: string; layout: string }
  /** Why typesetting failed. */
  error?: string
}

/** Either the files still needed, or the finished result. */
export type EngineOutput =
  | { missing: string[] }
  | { missing: []; read: string[]; report: EngineReport; pdf?: Uint8Array; ms: number }

export type FinishedOutput = Extract<EngineOutput, { read: string[] }>

export interface RustEngine {
  /**
   * Runs one job at a time. Of the waiting jobs with a `ticket` only the one
   * with the highest runs; the others reject. Jobs without one always run.
   */
  run(input: EngineInput, ticket?: number): Promise<EngineOutput>
}

export interface PreviewRequest {
  path: string
  source: string
  locale: string
}

/** Rounds of asking for files: settings, profile, theme and its files, then spare ones. */
const MAX_ROUNDS = 8

/** Waits between tries for a file another program is writing. */
const RETRY_MS = [50, 200]

const isDomError = (error: unknown, name: string) => error instanceof DOMException && error.name === name

/**
 * A file that does not exist, or vanished while being read, is `null`. One
 * that exists but cannot be read fails: rendering without it would silently
 * use defaults instead.
 */
async function readFile(provider: StorageProvider, path: string): Promise<Uint8Array | null> {
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await provider.read(path)
      if (result.ok) return result.value.bytes
      if (result.error.code === 'not-found' || result.error.code === 'invalid-path') return null
      throw new Error(`The workspace could not be read (${result.error.code}).`)
    } catch (error) {
      if (isDomError(error, 'NotFoundError')) return null
      if (!isDomError(error, 'NotReadableError')) throw error
      if (attempt >= RETRY_MS.length) throw new Error(`"${path}" could not be read.`, { cause: error })
      await new Promise(resolve => setTimeout(resolve, RETRY_MS[attempt]))
    }
  }
}

// Counted across workspaces, since they share one engine.
let tickets = 0

/**
 * Checks and renders documents of a workspace with the Rust engine, reading
 * only the files the engine asks for.
 */
export function createRustPreview(
  engine: RustEngine,
  provider: StorageProvider,
  listPaths: () => string[],
  now = () => new Date(),
) {
  // What the last document read, so the next run usually needs no second round.
  let wanted: string[] = []

  /** `keep` renders for an export, which a newer preview must not replace. */
  return async ({ path, source, locale }: PreviewRequest, { keep = false } = {}): Promise<FinishedOutput> => {
    const own = keep ? undefined : ++tickets
    const paths = listPaths()
    const today = localDateString(now())
    const files = new Map<string, Uint8Array | null>()
    let missing = wanted
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const bytes = await Promise.all(missing.map(file => readFile(provider, file)))
      missing.forEach((file, index) => files.set(file, bytes[index]))
      const output = await engine.run({ paths, files, path, source, locale, today }, own)
      if ('read' in output) {
        wanted = output.read
        return output
      }
      missing = output.missing
    }
    throw new Error('The workspace changed too often to be read.')
  }
}
