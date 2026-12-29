/**
 * The twelve agent tools on top of the Rust `wisch-core` implementation
 * (`crates/wisch-core/src/agent_commands/`). wisch-core validates inputs,
 * edits, history writes and planned file changes; this file reads the files it
 * asks for and runs the planned writes through the storage provider.
 *
 * Text rendering stays in the app: the worker engine checks and typesets with
 * the full Rust engine, and the typed/lenient main-thread core has no Typst.
 * `render_preview` and `prepare_export` therefore check (using an injected
 * checker when present, or the Rust pipeline) and then call the injected
 * render callback. No async WASM crossing can be left pending by a trap.
 */
import type { Diagnostic } from '../diagnostics'
import {
  currentCore,
  localDateString,
  loadCore,
  type AgentAnalyzeOptions,
  type AgentCommandOptions,
  type HistoryWriteFiles,
  type LayoutDeclaration,
  type LineMap,
  type PaperFormat,
  type Theme,
  type VersionRef,
} from './index'
import { recordEntry } from './history'
import type { HistoryEntry } from './history'
import {
  readText,
  type StorageEntry,
  type StorageError,
  type StorageProvider,
  type VersionTag,
} from '../storage/provider'
import { clean, execute, plan, tagFromRef } from './write'

/** Every tool exposed to agents; see docs/spec/agents.md and docs/spec/agent-commands.md. */
export type AgentCommandName =
  | 'list_workspace'
  | 'read_file'
  | 'get_layout_fields'
  | 'create_document'
  | 'set_field'
  | 'replace_text'
  | 'write_document'
  | 'write_file'
  | 'validate'
  | 'render_preview'
  | 'save_version'
  | 'prepare_export'

export type AgentErrorCode =
  | 'invalid-input'
  | 'invalid-path'
  | 'path-not-allowed'
  | 'not-found'
  | 'stale'
  | 'ambiguous'
  | 'invalid-source'
  | 'blocked'
  | 'render-failed'
  | 'not-supported'
  | 'target-exists'
  | 'permission-lost'
  | 'internal'

export interface AgentError {
  code: AgentErrorCode
  message?: string
  path?: string
  /** Present on `stale` only: the file's current tag, or null when it does not exist. */
  currentVersionTag?: VersionTag | null
  /** Present on `ambiguous`: how many occurrences were found. */
  count?: number
  /** Present on `blocked`: every diagnostic that prevents PDF export. */
  blocking?: Diagnostic[]
  /** Present on validation failures. */
  diagnostics?: Diagnostic[]
}

/** Every command resolves to this shape and never throws. */
export type AgentResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: AgentError }

export interface JsonSchema {
  type?: string | string[]
  description?: string
  properties?: Record<string, JsonSchema>
  required?: string[]
  additionalProperties?: boolean | JsonSchema
  items?: JsonSchema
  enum?: readonly unknown[]
  const?: unknown
  anyOf?: JsonSchema[]
  oneOf?: JsonSchema[]
  minimum?: number
  minLength?: number
  format?: string
  $defs?: Record<string, JsonSchema>
}

export interface AgentToolSchema {
  name: AgentCommandName
  description: string
  inputSchema: JsonSchema
  outputSchema: JsonSchema
}

export type WorkspaceFileKind =
  | 'document'
  | 'template'
  | 'profile'
  | 'theme'
  | 'layout'
  | 'asset'
  | 'workspace-settings'

export interface WorkspaceListing {
  files: Array<{
    path: string
    kind: WorkspaceFileKind
    id?: string
    size?: number
    versionTag?: VersionTag
  }>
}

export interface ReadFileResult {
  path: string
  content: string
  versionTag: VersionTag
  kind: WorkspaceFileKind
}

export interface LayoutFieldsResult {
  layout: string
  fields: LayoutDeclaration['fields']
  profile: LayoutDeclaration['profile']
  diagnostics: Diagnostic[]
  source?: string
}

export interface WriteResult {
  path: string
  versionTag: VersionTag
}

export interface ReplaceTextResult extends WriteResult {
  replaced: number
}

export interface ValidateResult {
  path: string
  diagnostics: Diagnostic[]
  canExport: boolean
  blocking: Diagnostic[]
}

export interface RenderPreviewResult {
  pageCount: number
  pages: Uint8Array[]
  warnings: string[]
}

export interface SaveVersionResult {
  path: string
  entry: HistoryEntry
}

export interface PrepareExportResult {
  pdf: Uint8Array
  pageCount: number
  warnings: string[]
}

/** Everything a renderer needs to turn a validated document into Typst/PDF. */
/** The files and fonts the renderer needs, plus any media/theme problems. */
export interface RenderAssets {
  /** Bytes for Typst's file shadow, keyed by virtual path (`media/...` or `theme/...`). */
  files: Record<string, Uint8Array>
  /** Extra font files to load for the Typst compile. */
  fonts: Uint8Array[]
  /** Maps each media reference as written to its virtual path in `files`. */
  pathMap: Record<string, string>
  diagnostics: Diagnostic[]
}

export interface DocumentAnalysis {
  path: string
  source: string
  versionTag: VersionTag | null
  /** Frontmatter fields as written (formulas still present). */
  data: Record<string, unknown>
  /** Frontmatter fields after formula computation. */
  computed: Record<string, unknown>
  body: string
  bodyStartLine: number
  /** Body after placeholders are filled. */
  markdown: string
  /** Body converted to Typst markup. */
  typst: string
  /** 1-based Typst body line → 1-based line of `markdown` (the filled body). */
  lineMap: LineMap
  settings: {
    profile: string | null
    theme: string
    layout: string
    locale: string
    paper: PaperFormat
  }
  profile: { id: string; data: Record<string, unknown> } | null
  theme: { id: string; theme: Theme | null; source: string | null }
  layout: { id: string; source: string | null; declaration: LayoutDeclaration }
  assets: RenderAssets
  diagnostics: Diagnostic[]
  canExport: boolean
  blocking: Diagnostic[]
}

/** What the commands themselves need to know about a checked document. */
export type CheckedDocument = Pick<DocumentAnalysis,
  'path' | 'source' | 'versionTag' | 'diagnostics' | 'canExport' | 'blocking'>

export type RenderCallback = (
  request: DocumentAnalysis,
) => RenderOutput | Promise<RenderOutput>

export interface RenderOutput {
  pdf: Uint8Array
  pageCount: number
  /** Small page images for previews. */
  pages: Uint8Array[]
  warnings: string[]
}

export interface AgentCommandsOptions {
  provider: StorageProvider
  render?: RenderCallback
  /** Checks a document; defaults to the Rust pipeline. */
  analyze?: (path: string) => Promise<AgentResult<CheckedDocument>>
  /** Used when neither the document nor the workspace sets a locale. */
  browserLocale?: string
  /** Clock for history entries; defaults to `new Date()`. */
  now?: () => Date
}

export interface ListWorkspaceInput {
  // no arguments
}

export interface ReadFileInput {
  path: string
}

export interface GetLayoutFieldsInput {
  layout: string
}

export interface CreateDocumentInput {
  path: string
  baseVersionTag: VersionTag | null
  template?: string
  title?: string
}

export interface SetFieldInput {
  path: string
  baseVersionTag: VersionTag | null
  field: string
  value: unknown
}

export interface ReplaceTextInput {
  path: string
  baseVersionTag: VersionTag | null
  find: string
  replace: string
  occurrence?: number
}

export interface WriteDocumentInput {
  path: string
  baseVersionTag: VersionTag | null
  content: string
}

export interface WriteFileInput {
  path: string
  baseVersionTag: VersionTag | null
  content: string
}

export interface DocumentPathInput {
  path: string
}

export interface SaveVersionInput {
  path: string
  baseVersionTag: VersionTag | null
  /** Omit to use the next simple version name (v1, v2, ...). */
  name?: string
  /** Optional note describing what changed. */
  note?: string
}

export interface AgentCommands {
  list_workspace(input?: ListWorkspaceInput): Promise<AgentResult<WorkspaceListing>>
  read_file(input: ReadFileInput): Promise<AgentResult<ReadFileResult>>
  get_layout_fields(input: GetLayoutFieldsInput): Promise<AgentResult<LayoutFieldsResult>>
  create_document(input: CreateDocumentInput): Promise<AgentResult<WriteResult>>
  set_field(input: SetFieldInput): Promise<AgentResult<WriteResult>>
  replace_text(input: ReplaceTextInput): Promise<AgentResult<ReplaceTextResult>>
  write_document(input: WriteDocumentInput): Promise<AgentResult<WriteResult>>
  write_file(input: WriteFileInput): Promise<AgentResult<WriteResult>>
  validate(input: DocumentPathInput): Promise<AgentResult<ValidateResult>>
  render_preview(input: DocumentPathInput): Promise<AgentResult<RenderPreviewResult>>
  save_version(input: SaveVersionInput): Promise<AgentResult<SaveVersionResult>>
  prepare_export(input: DocumentPathInput): Promise<AgentResult<PrepareExportResult>>
  /** Commands own no resources now; kept for callers that dispose bridges. */
  dispose(): void
}

export type { Diagnostic }

/** The twelve tool schemas, exactly as `crates/wisch-core/src/agent_commands/schemas.json`. */
export async function agentCommandSchemas(): Promise<AgentToolSchema[]> {
  return await currentCore().agentToolSchemas() as AgentToolSchema[]
}

/** Maps provider errors to command errors; conflicts become typed `stale` errors. */
export function storageError(error: StorageError): AgentError {
  switch (error.code) {
    case 'conflict':
      return { code: 'stale', currentVersionTag: error.actualVersionTag }
    case 'invalid-path':
      return { code: 'invalid-path', message: `Invalid path '${error.path}'.`, path: error.path }
    case 'not-found':
      return { code: 'not-found', message: `File '${error.path}' was not found.`, path: error.path }
    case 'permission-lost':
      return { code: 'permission-lost', message: 'Workspace access was lost.' }
    case 'target-exists':
      return { code: 'target-exists', message: `A file already exists at '${error.path}'.`, path: error.path }
    case 'missing-template':
      return { code: 'not-found', message: `Template '${error.path}' was not found.`, path: error.path }
  }
}

/** Validates and normalizes a document path with the Rust core. */
export async function normalizeDocumentPath(input: unknown): Promise<AgentResult<string>> {
  return await currentCore().agentDocumentPath(input) as AgentResult<string>
}

function failure<T>(error: AgentError): AgentResult<T> {
  return { ok: false, error }
}

function invalidInput<T>(message: string): AgentResult<T> {
  return failure({ code: 'invalid-input', message })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Never throws: unexpected errors become an `internal` error result. */
async function guard<T>(task: () => Promise<AgentResult<T>>): Promise<AgentResult<T>> {
  try {
    return await task()
  } catch (error) {
    return failure({
      code: 'internal',
      message: error instanceof Error ? error.message : String(error),
    })
  }
}

function decodeAnalysis(result: AgentResult<DocumentAnalysis>): AgentResult<DocumentAnalysis> {
  if (!result.ok) return result
  const { value } = result
  const assets = value.assets as unknown as {
    files?: Record<string, Uint8Array | number[]>
    fonts?: Array<Uint8Array | number[]>
    pathMap?: Record<string, string>
    diagnostics?: Diagnostic[]
  } | undefined
  if (!assets) return result
  const files: Record<string, Uint8Array> = {}
  for (const [path, bytes] of Object.entries(assets.files ?? {})) {
    files[path] = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  }
  const fonts = (assets.fonts ?? []).map(bytes => bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))
  return {
    ok: true,
    value: {
      ...value,
      assets: {
        files,
        fonts,
        pathMap: assets.pathMap ?? {},
        diagnostics: assets.diagnostics ?? [],
      },
    },
  }
}

function resolveResult<T>(
  result: AgentResult<unknown>,
  tags: readonly (VersionTag | undefined)[],
): AgentResult<T> {
  if (!result.ok) return result as AgentResult<T>
  const value = result.value
  if (typeof value === 'object' && value !== null && 'versionTag' in value) {
    const tag = (value as { versionTag?: unknown }).versionTag
    if (typeof tag === 'object' && tag !== null && 'kind' in tag) {
      const resolved = tagFromRef(tag as VersionRef, tags)
      return { ok: true, value: { ...(value as Record<string, unknown>), versionTag: resolved } as T }
    }
  }
  return result as AgentResult<T>
}

const LISTING_COMMANDS: ReadonlySet<AgentCommandName> = new Set([
  'list_workspace',
  'get_layout_fields',
  'create_document',
  'validate',
])

export function createAgentCommands(options: AgentCommandsOptions): AgentCommands {
  const { provider, render } = options
  const browserLocale = options.browserLocale ?? 'en'
  const now = options.now ?? (() => new Date())

  async function listEntries(): Promise<{ ok: true; value: StorageEntry[] } | { ok: false; error: AgentError }> {
    const listed = await provider.list()
    if (!listed.ok) return { ok: false, error: storageError(listed.error) }
    return { ok: true, value: listed.value }
  }

  async function analyzeStored(path: string): Promise<AgentResult<DocumentAnalysis>> {
    const listed = await listEntries()
    if (!listed.ok) return failure(listed.error)
    const analyzeOptions: AgentAnalyzeOptions = {
      path,
      browserLocale,
      today: localDateString(now()),
    }
    const planned = await plan<AgentResult<DocumentAnalysis>>(provider, (core, files) =>
      core.agentAnalyze(analyzeOptions, listed.value, files))
    if (!planned.ok) return failure(storageError(planned.error))
    return decodeAnalysis(clean<AgentResult<DocumentAnalysis>>(planned.result))
  }

  async function analyze(path: string): Promise<AgentResult<CheckedDocument>> {
    if (options.analyze) return await options.analyze(path)
    return await analyzeStored(path)
  }

  async function command<T>(name: AgentCommandName, input: unknown): Promise<AgentResult<T>> {
    return guard(async () => {
      let entries: StorageEntry[] = []
      if (LISTING_COMMANDS.has(name)) {
        const listed = await listEntries()
        if (!listed.ok) return failure(listed.error)
        entries = listed.value
      }
      const at = now()
      const commandOptions: AgentCommandOptions = {
        browserLocale,
        now: at.toISOString(),
        today: localDateString(at),
      }
      const planned = await plan<AgentResult<unknown>>(provider, (core, files) =>
        core.agentCommand(name, input, commandOptions, entries, files))
      if (!planned.ok) return failure(storageError(planned.error))
      const result = clean<AgentResult<unknown>>(planned.result)
      if (!result.ok) return result as AgentResult<T>
      const executed = await execute(provider, planned.actions, (_action, error) => storageError(error))
      if (!executed.ok) return failure(executed.error)
      return resolveResult<T>(result, executed.tags)
    })
  }

  const commands: AgentCommands = {
    list_workspace(input?: ListWorkspaceInput): Promise<AgentResult<WorkspaceListing>> {
      return command<WorkspaceListing>('list_workspace', input ?? {})
    },

    read_file(input: ReadFileInput): Promise<AgentResult<ReadFileResult>> {
      return command<ReadFileResult>('read_file', input)
    },

    get_layout_fields(input: GetLayoutFieldsInput): Promise<AgentResult<LayoutFieldsResult>> {
      return command<LayoutFieldsResult>('get_layout_fields', input)
    },

    create_document(input: CreateDocumentInput): Promise<AgentResult<WriteResult>> {
      return command<WriteResult>('create_document', input)
    },

    set_field(input: SetFieldInput): Promise<AgentResult<WriteResult>> {
      return command<WriteResult>('set_field', input)
    },

    replace_text(input: ReplaceTextInput): Promise<AgentResult<ReplaceTextResult>> {
      return command<ReplaceTextResult>('replace_text', input)
    },

    write_document(input: WriteDocumentInput): Promise<AgentResult<WriteResult>> {
      return command<WriteResult>('write_document', input)
    },

    write_file(input: WriteFileInput): Promise<AgentResult<WriteResult>> {
      return command<WriteResult>('write_file', input)
    },

    validate(input: DocumentPathInput): Promise<AgentResult<ValidateResult>> {
      return command<ValidateResult>('validate', input)
    },

    render_preview(input: DocumentPathInput): Promise<AgentResult<RenderPreviewResult>> {
      return guard(async () => {
        if (!isRecord(input)) return invalidInput('Input must be an object.')
        if (typeof input.path !== 'string') return invalidInput('path must be a string.')
        const analysis = await analyze(input.path)
        if (!analysis.ok) return analysis
        if (!render) return failure({ code: 'not-supported', message: 'No renderer is configured.' })
        let output: RenderOutput
        try {
          output = await render(analysis.value as unknown as DocumentAnalysis)
        } catch (error) {
          return failure({
            code: 'render-failed',
            message: error instanceof Error ? error.message : String(error),
          })
        }
        return {
          ok: true,
          value: {
            pageCount: output.pageCount,
            pages: output.pages,
            warnings: output.warnings,
          },
        }
      })
    },

    save_version(input: SaveVersionInput): Promise<AgentResult<SaveVersionResult>> {
      return command<SaveVersionResult>('save_version', input)
    },

    prepare_export(input: DocumentPathInput): Promise<AgentResult<PrepareExportResult>> {
      return guard(async () => {
        if (!isRecord(input)) return invalidInput('Input must be an object.')
        if (typeof input.path !== 'string') return invalidInput('path must be a string.')
        const analysis = await analyze(input.path)
        if (!analysis.ok) return analysis
        if (!analysis.value.canExport) {
          return failure({
            code: 'blocked',
            message: 'Document has blocking diagnostics and cannot be exported.',
            blocking: analysis.value.blocking,
            diagnostics: analysis.value.diagnostics,
          })
        }
        if (!render) return failure({ code: 'not-supported', message: 'No renderer is configured.' })
        let output: RenderOutput
        try {
          output = await render(analysis.value as unknown as DocumentAnalysis)
        } catch (error) {
          return failure({
            code: 'render-failed',
            message: error instanceof Error ? error.message : String(error),
          })
        }
        const recorded = await recordEntry(provider, analysis.value.path, analysis.value.source, {
          kind: 'export',
          now: now(),
        })
        if (!recorded.ok) return failure(storageError(recorded.error))
        return {
          ok: true,
          value: {
            pdf: output.pdf,
            pageCount: output.pageCount,
            warnings: output.warnings,
          },
        }
      })
    },

    dispose(): void {},
  }

  return commands
}

/** Checks unsaved source through the Rust pipeline, like the editor's check. */
export async function analyzeSource(
  provider: StorageProvider,
  path: string,
  source: string,
  options: { versionTag?: string | null; browserLocale?: string; now?: Date } = {},
): Promise<AgentResult<DocumentAnalysis>> {
  try {
    const listed = await provider.list()
    if (!listed.ok) return failure(storageError(listed.error))
    const analyzeOptions: AgentAnalyzeOptions = {
      path,
      source,
      versionTag: options.versionTag ?? null,
      browserLocale: options.browserLocale ?? 'en',
      today: localDateString(options.now ?? new Date()),
    }
    const core = await loadCore()
    const files: HistoryWriteFiles = {}
    for (;;) {
      const next = await core.agentAnalyze(analyzeOptions, listed.value, files)
      if ('need' in next) {
        const read = await readText(provider, next.need)
        if (read.ok) {
          files[next.need] = { text: read.value.text, tag: read.value.versionTag }
        } else if (read.error.code === 'not-found') {
          files[next.need] = null
        } else {
          return failure(storageError(read.error))
        }
        continue
      }
      return decodeAnalysis(clean<AgentResult<DocumentAnalysis>>(next.result))
    }
  } catch (error) {
    return failure({
      code: 'internal',
      message: error instanceof Error ? error.message : String(error),
    })
  }
}
