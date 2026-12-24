import type { Diagnostic } from '../diagnostics'
import type { LayoutDeclaration } from '../layouts'
import type { LineMap } from '../markdown'
import type { RenderAssets } from '../assets'
import type { Theme } from '../theme'
import type { HistoryEntry } from '../history'
import type { VersionTag } from '../storage/provider'
import type { PaperFormat } from '../paper'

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
  /** Body after Liquid placeholders are filled. */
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

/**
 * The injected renderer. Core never imports a browser or Typst engine directly.
 * It gets what `analyze` returned, so an app that injects `analyze` injects a
 * renderer for its result.
 */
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
  provider: import('../storage/provider').StorageProvider
  /** Optional workspace index. One is created lazily when omitted. */
  index?: import('../workspace').WorkspaceIndex
  render?: RenderCallback
  /** Checks a document; defaults to the TypeScript pipeline. */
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
  name: string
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
  /** Disposes the internally created index, if any. */
  dispose(): void
}

export type { Diagnostic }
