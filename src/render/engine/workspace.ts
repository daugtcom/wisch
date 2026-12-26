import { localDateString } from '../../core/date'
import type { Diagnostic } from '../../core/diagnostics'
import type { LayoutDeclaration } from '../../core/layouts'
import type { LineMap } from '../../core/markdown'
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
  /** Also typeset the PDF, not only check. */
  render: boolean
}

/** What the engine found out about a document. */
export interface EngineReport {
  diagnostics: Diagnostic[]
  /** The diagnostics that block export. */
  blocking: Diagnostic[]
  canExport: boolean
  settings: { profile: string | null; theme: string; layout: string; locale: string; paper: string }
  layout: { declaration: LayoutDeclaration }
  /** The body as written, its first line, and with placeholders filled. */
  body: string
  bodyStartLine: number
  markdown: string
  /** Typst body line to line of `markdown`, for jumping from the preview. */
  lineMap: LineMap
  pageCount?: number
  /** Why typesetting failed. */
  error?: string
}

/** Either the files still needed, or the finished result. */
export type EngineOutput =
  | { missing: string[] }
  | { missing: []; read: string[]; report: EngineReport; pdf?: Uint8Array; ms: number }

/** Of the waiting jobs of one lane only the newest runs. */
export interface Ticket {
  lane: object
  number: number
}

export interface Engine {
  /** Runs one job at a time. A waiting job replaced by a newer ticket rejects. */
  run(input: EngineInput, ticket?: Ticket): Promise<EngineOutput>
}

/**
 * A checked document and everything it was checked with, so it can be typeset
 * from exactly the same inputs.
 */
export interface Analysis extends EngineReport, Omit<EngineInput, 'render'> {}

export interface Rendered {
  pdf: Uint8Array
  pageCount: number
}

export interface Request {
  path: string
  source: string
  locale: string
}

export interface Options {
  /** For an export, which a newer preview must not replace. */
  keep?: boolean
}

export interface EngineWorkspace {
  analyze(request: Request, options?: Options): Promise<Analysis>
  /** Typesets an analysis; rejects with Typst's message when that fails. */
  render(analysis: Analysis, options?: Options): Promise<Rendered>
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
async function readFile(provider: Pick<StorageProvider, 'read'>, path: string): Promise<Uint8Array | null> {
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

function measure(name: string, duration: number) {
  performance.measure(name, { start: Math.max(0, performance.now() - duration), duration })
}

/**
 * Checks and typesets the documents of a workspace, reading only the files the
 * engine asks for.
 */
export function createEngineWorkspace(
  engine: Engine,
  provider: Pick<StorageProvider, 'read'>,
  listPaths: () => string[] | Promise<string[]>,
  now = () => new Date(),
): EngineWorkspace {
  // What the last document read, so the next run usually needs no second round.
  let wanted: string[] = []
  const lanes = { analyze: { lane: {}, number: 0 }, render: { lane: {}, number: 0 } }

  function ticket(kind: keyof typeof lanes, { keep }: Options): Ticket | undefined {
    if (keep) return undefined
    const { lane } = lanes[kind]
    return { lane, number: ++lanes[kind].number }
  }

  return {
    async analyze({ path, source, locale }, options = {}) {
      const own = ticket('analyze', options)
      const paths = await listPaths()
      const today = localDateString(now())
      const files = new Map<string, Uint8Array | null>()
      const input = { paths, files, path, source, locale, today }
      let missing = wanted
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const bytes = await Promise.all(missing.map(async file => {
          try {
            return await readFile(provider, file)
          } catch (error) {
            // The previous document's read-ahead is only a hint. If the engine
            // still needs the file it asks again below, where the error fails.
            if (round === 0 && wanted.length > 0) return undefined
            throw error
          }
        }))
        missing.forEach((file, index) => {
          if (bytes[index] !== undefined) files.set(file, bytes[index])
        })
        const output = await engine.run({ ...input, render: false }, own)
        if ('read' in output) {
          wanted = output.read
          measure('wisch:analyze', output.ms)
          return { ...input, ...output.report }
        }
        missing = output.missing
      }
      throw new Error('The workspace changed too often to be read.')
    },

    async render(analysis, options = {}) {
      const { paths, files, path, source, locale, today } = analysis
      const output = await engine.run({ paths, files, path, source, locale, today, render: true }, ticket('render', options))
      if (!('read' in output)) throw new Error('The workspace changed while the PDF was made.')
      measure('wisch:compile', output.ms)
      const { pdf, report } = output
      if (!pdf || report.pageCount === undefined) throw new Error(report.error ?? 'The PDF could not be rendered.')
      return { pdf, pageCount: report.pageCount }
    },
  }
}

const sameBytes = (a: Uint8Array | null | undefined, b: Uint8Array | null | undefined) =>
  a === b || Boolean(a && b && a.length === b.length && a.every((byte, index) => byte === b[index]))

/** Whether two analyses would typeset the same PDF. */
export function sameInputs(a: Analysis, b: Analysis): boolean {
  return a.path === b.path && a.source === b.source && a.locale === b.locale && a.today === b.today
    && a.paths.length === b.paths.length && a.paths.every((path, index) => path === b.paths[index])
    && a.files.size === b.files.size && [...a.files].every(([path, bytes]) => b.files.has(path) && sameBytes(bytes, b.files.get(path)))
}
