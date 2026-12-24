import { localDateString } from '../../core/date'
import type { StorageProvider } from '../../core/storage/provider'
import { createFileReader } from './files'

export interface EngineInput {
  files: Map<string, Uint8Array>
  path: string
  source: string
  locale: string
  /** The user's local day as `YYYY-MM-DD`; the engine has no clock. */
  today: string
}

export interface EngineOutput {
  pdf: Uint8Array
  canExport: boolean
  checkMs: number
  renderMs: number
}

export interface RustEngine {
  run(input: EngineInput): Promise<EngineOutput>
}

export interface PreviewRequest {
  path: string
  source: string
  locale: string
}

/** Checks and renders one document of a workspace with the Rust engine. */
export function createRustPreview(engine: RustEngine, provider: StorageProvider, now = () => new Date()) {
  const readFiles = createFileReader(provider)
  return async ({ path, source, locale }: PreviewRequest): Promise<EngineOutput> => {
    const files = await readFiles()
    return engine.run({ files, path, source, locale, today: localDateString(now()) })
  }
}
