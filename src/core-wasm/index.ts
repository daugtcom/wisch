/**
 * The core facade of the web app.
 *
 * The app calls the Rust `wisch-core` either as a main-thread WASM module
 * (the hosted website) or over the loopback JSON API of `wisch ui` (the local
 * app). The backend is chosen at build time through `virtual:wisch-core-provider`,
 * so the `ui` build never imports or resolves the WASM modules.
 *
 * The WASM backend answers synchronously; the HTTP backend returns promises.
 * Every method is therefore typed `Awaitable<T>`: app code awaits the value,
 * and synchronous render paths use `useCoreQuery` from `src/app/core-hooks.ts`.
 * Static lookups (built-in themes, layouts, paper formats, AGENTS.md names)
 * are answered synchronously by both backends.
 */
import type { StorageEntry, StorageEvent } from '../storage/provider'
import type {
  CompareResult,
  HistoryEntry,
  PruneResult,
  RecordJson,
  RestoreOutcome,
  StorageOutcome,
  TemplateOutcome,
} from './history'
import type {
  EntityKind,
  MoveDocumentOutcome,
  MoveOptionsJson,
  RenameOutcome,
} from './move'
import type { WorkspaceDiagnostic, WorkspaceEntry, WorkspaceFile, WorkspaceKind, WorkspaceSettings } from './workspace'
import type { AgentResult, AgentToolSchema, DocumentAnalysis as AgentDocumentAnalysis } from './agent-commands'
import type { WriteAgentsMdResult } from './agents'

/** A value the WASM backend returns directly and the HTTP backend as a promise. */
export type Awaitable<T> = T | Promise<T>

/** Chains the next step on a value that may already be ready (the WASM backend). */
export function chain<T, U>(value: Awaitable<T>, next: (value: T) => Awaitable<U>): Awaitable<U> {
  return value instanceof Promise ? value.then(next) : next(value)
}

export interface AgentCommandOptions {
  browserLocale: string
  /** ISO timestamp for history entries. */
  now: string
  /** Local date as YYYY-MM-DD for date defaults and placeholders. */
  today: string
}

export interface AgentAnalyzeOptions {
  path: string
  /** Unsaved editor text; omitted to analyze the stored file. */
  source?: string
  versionTag?: string | null
  browserLocale: string
  today: string
}

export type ConflictChoice = 'keep-mine' | 'keep-theirs' | 'keep-copy'

/** A file supplied to the document tracker: its text and version tag. */
export type TrackerFile = { text: string; tag: string }
export type TrackerFiles = Record<string, TrackerFile | null>

export type TrackerEventJson =
  | { type: 'reloaded'; source: string; versionTag: string | null }
  | { type: 'conflict'; externalSource: string | null; externalVersionTag: string | null }

export type TrackerStorageError = {
  code?: string
  path?: string
  message?: string
  actualVersionTag?: string | null
}

export type TrackerSaveResult =
  | { kind: 'saved'; versionTag: VersionRef }
  | { kind: 'conflict'; externalSource: string | null; externalVersionTag: string | null }
  | { kind: 'error'; error: TrackerStorageError }

export type TrackerResolveResult =
  | { kind: 'resolved'; source: string; versionTag: VersionRef | null }
  | { kind: 'error'; message: string }

/** One step of a tracker operation: a file to read, or planned writes and the result. */
export type TrackerStep<T> = { need: string } | { actions: CoreAction[]; result: T }

/** The state machine for one open document. */
export interface DocumentTrackerState {
  path(): Awaitable<string>
  baseVersionTag(): Awaitable<string | null>
  savedSource(): Awaitable<string | null>
  isDirty(): Awaitable<boolean>
  edit(source: string): Awaitable<void>
  confirmTag(tag: string): Awaitable<void>
  duplicate(): Awaitable<DocumentTrackerState>
  free(): Awaitable<void>
  apply(events: StorageEvent[], files: TrackerFiles): Awaitable<TrackerStep<TrackerEventJson[]>>
  save(source: string, files: TrackerFiles): Awaitable<TrackerStep<TrackerSaveResult>>
  resolveConflict(choice: ConflictChoice, mine: string | null, files: TrackerFiles): Awaitable<TrackerStep<TrackerResolveResult>>
}

export interface Core {
  /** True for the synchronous WASM provider; lets hooks compute in render. */
  readonly synchronous?: boolean

  createDocumentTracker(path: string, file: TrackerFile | null): Awaitable<DocumentTrackerState>
  workspaceIdentity(parts: number[][]): Awaitable<string>
  classifyFile(path: string): Awaitable<WorkspaceFile>
  /** An empty index. Its caller reads the files; see `createWorkspaceIndex`. */
  createWorkspaceIndexState(): Awaitable<WorkspaceIndexState>
  /** `files` holds the history files read so far; see `listEntries`. */
  historyEntries(documentPath: string, files: HistoryFiles): Awaitable<HistoryStep<HistoryEntry[]>>
  historyEntryPath(documentPath: string, entryId: string, files: HistoryFiles): Awaitable<HistoryStep<string>>
  compareSources(before: string, after: string, filename: string): Awaitable<CompareResult>
  recordEntry(documentPath: string, source: string, options: RecordJson, files: HistoryWriteFiles): Awaitable<WriteStep<StorageOutcome<HistoryEntry | null>>>
  renameDocumentHistory(from: string, to: string, files: HistoryWriteFiles): Awaitable<WriteStep<StorageOutcome<boolean>>>
  pruneEntries(documentPath: string, now: string, files: HistoryWriteFiles): Awaitable<WriteStep<StorageOutcome<PruneResult>>>
  restoreEntry(documentPath: string, entryId: string, expected: string | null, now: string, files: HistoryWriteFiles): Awaitable<WriteStep<RestoreOutcome>>
  restoreField(documentPath: string, entryId: string, field: string, expected: string | null, now: string, files: HistoryWriteFiles): Awaitable<WriteStep<RestoreOutcome>>
  restoreTextChanges(documentPath: string, entryId: string, selected: number[], expected: string | null, now: string, files: HistoryWriteFiles): Awaitable<WriteStep<RestoreOutcome>>
  createFromTemplate(templateId: string, target: string, files: HistoryWriteFiles): Awaitable<WriteStep<TemplateOutcome>>
  duplicateDocument(sourcePath: string, target: string, files: HistoryWriteFiles): Awaitable<WriteStep<TemplateOutcome>>
  saveAsTemplate(documentPath: string, templateId: string, files: HistoryWriteFiles): Awaitable<WriteStep<TemplateOutcome>>
  moveDocument(from: string, to: string, options: MoveOptionsJson, entries: StorageEntry[], files: HistoryWriteFiles): Awaitable<WriteStep<MoveDocumentOutcome>>
  renameEntity(kind: EntityKind, oldName: string, newName: string, updateReferences: boolean, entries: StorageEntry[], files: HistoryWriteFiles): Awaitable<WriteStep<RenameOutcome>>
  removeTemplateField(source: string): Awaitable<string>
  parseDocument(source: string, file: string): Awaitable<ParsedDocument>
  frontmatterRegion(source: string): Awaitable<FrontmatterRegion>
  frontmatterFieldLine(source: string, field: string): Awaitable<number | null>
  setFieldValue(source: string, path: FieldPath, edit: FieldEdit): Awaitable<EditResult>
  replaceFrontmatterText(source: string, text: string): Awaitable<EditResult>
  getFieldValue(data: unknown, path: FieldPath): Awaitable<{ value?: unknown }>
  formatScalar(value: unknown): Awaitable<string>
  documentSettingsFromData(data: Record<string, unknown>): Awaitable<SettingsOverrides>
  resolveSettings(input: SettingsInput): Awaitable<ResolvedSettings>
  recordSettings(source: string, file: string, active: ActiveSettings): Awaitable<{ source: string; recorded: boolean }>
  setTemplateField(source: string, id: string): Awaitable<string>
  computeFormulas(data: Record<string, unknown>): Awaitable<{ data: Record<string, unknown>; diagnostics: FormulaDiagnostic[] }>
  markdownToHtml(body: string): Awaitable<string>
  markdownToTypst(body: string): Awaitable<{ typst: string; diagnostics: MarkdownDiagnostic[]; lineMap: LineMap }>
  parseLayoutFields(source: string): Awaitable<{ declaration: LayoutDeclaration; diagnostics: LayoutDiagnostic[] }>
  builtinLayoutIds(): BuiltinLayoutId[]
  builtinLayoutSource(id: string): string | null
  validateAgainstLayout(declaration: LayoutDeclaration, data: Record<string, unknown>, profile: Record<string, unknown> | null): Awaitable<LayoutValidationProblem[]>
  validateProfile(profile: Record<string, unknown>): Awaitable<ProfileValidationProblem[]>
  isCalendarDate(value: unknown): Awaitable<boolean>
  isBlankDate(value: unknown): Awaitable<boolean>
  withDocumentDates(data: Record<string, unknown>, today: string): Awaitable<Record<string, unknown>>
  paperFormats(): PaperFormat[]
  defaultPaperFormat(): PaperFormat
  isPaperFormat(value: unknown): value is PaperFormat
  typstPaper(format: PaperFormat): Awaitable<'a4' | 'us-letter'>
  defaultTheme(): Theme
  typstString(value: string): Awaitable<string>
  builtinThemeIds(): BuiltinThemeId[]
  parseTheme(source: unknown): Awaitable<{ theme: Theme; diagnostics: ThemeDiagnostic[] }>
  isBuiltinTheme(id: unknown): id is BuiltinThemeId
  builtinTheme(id: string): Theme | null
  agentToolSchemas(): Awaitable<AgentToolSchema[]>
  agentCommand(
    name: string,
    input: unknown,
    options: AgentCommandOptions,
    entries: StorageEntry[],
    files: HistoryWriteFiles,
  ): Awaitable<WriteStep<AgentResult<unknown>>>
  agentAnalyze(
    options: AgentAnalyzeOptions,
    entries: StorageEntry[],
    files: HistoryWriteFiles,
  ): Awaitable<WriteStep<AgentResult<AgentDocumentAnalysis>>>
  agentDocumentPath(input: unknown): Awaitable<AgentResult<string>>
  agentsMdPath(): string
  agentsMdMarker(): string
  agentsFormatGuide(): string
  agentsMdContent(guide?: string): Awaitable<string>
  agentFenceFor(content: string, language: string): Awaitable<string>
  buildCopyForAiText(input: unknown): Awaitable<string>
  extractMarkdownFromAiAnswer(answer: string): Awaitable<string>
  writeAgentsMd(content: string, files: HistoryWriteFiles): Awaitable<WriteStep<WriteAgentsMdResult>>
  collectCopyForAiText(
    files: readonly WorkspaceFile[],
    documentPath: string,
    source: string,
    supplied: HistoryWriteFiles,
  ): Awaitable<WriteStep<string>>
}

export interface WorkspaceSnapshot {
  files: WorkspaceFile[]
  directories: string[]
  settings: WorkspaceSettings | null
  diagnostics: WorkspaceDiagnostic[]
}

export interface WorkspaceIndexState {
  /** Replaces the files and folders. Call `setSettings` afterwards. */
  load(entries: StorageEntry[]): Awaitable<void>
  /** Returns whether `wisch.json` has to be read again. */
  apply(events: StorageEvent[]): Awaitable<boolean>
  /** The text of `wisch.json`, or null if it cannot be read. */
  setSettings(text: string | null): Awaitable<void>
  snapshot(): Awaitable<WorkspaceSnapshot>
  resolve(kind: WorkspaceKind, name: string): Awaitable<WorkspaceEntry | WorkspaceDiagnostic>
  /** Releases a server-side handle, when the backend has one. */
  dispose?(): Awaitable<void>
}

/** Text of history files by path; null for a file that does not exist. */
export type HistoryFiles = Record<string, string | null>

export type HistoryStep<T> =
  | { need: string }
  | { value: T }
  | { error: { code: 'not-found' | 'invalid-path'; path: string } }
  | { corrupt: string }

/**
 * A file read for a planned operation: its text (with a Markdown BOM kept)
 * or its bytes in base64, and its version tag.
 */
export type HistoryFile =
  | { text: string; tag: string }
  | { base64: string; tag: string }
export type HistoryWriteFiles = Record<string, HistoryFile | null>

/** How a planned write names the version it expects to replace. */
export type VersionRef =
  | { kind: 'any' }
  | { kind: 'absent' }
  | { kind: 'tag'; tag: string }
  | { kind: 'action'; index: number }

/** One write or delete of a planned operation, in order. */
export type CoreAction =
  | { kind: 'write'; path: string; text: string; expect: VersionRef }
  | { kind: 'write'; path: string; base64: string; expect: VersionRef }
  | { kind: 'delete'; path: string; expect: VersionRef; ignoreNotFound: boolean }

export type WriteStep<T> =
  | { need: string }
  | { actions: CoreAction[]; result: T | { corrupt: string } }

export interface ActiveSettings {
  profile: string | null
  theme: string
  layout: string
  locale: string
}

export type SettingsOverrides = Partial<ActiveSettings>

export interface SettingsInput {
  document: SettingsOverrides
  workspace: SettingsOverrides | null
  /** Theme suggested by the profile selected by an initial resolution. */
  suggested?: string
  /** Workspace lookups keyed by `kind:id`. */
  index?: Record<string, { path: string } | { severity: 'error' | 'warning'; message: string; suggestion?: string }>
  browserLocale: string
}

export interface ResolvedSettings {
  settings: ActiveSettings
  sources: Record<keyof ActiveSettings, 'document' | 'profile' | 'workspace' | 'builtin'>
  diagnostics: { severity: 'error' | 'warning'; code: string; message: string; suggestion?: string }[]
}

export interface ParsedDocument {
  data: Record<string, unknown>
  settings: ActiveSettings & { title: string; date: string; template: string }
  diagnostics: { severity: 'error' | 'warning'; code: string; message: string; line?: number; path: string }[]
  body: string
  bodyStartLine: number
  label: string
}

export interface FrontmatterRegion {
  status: 'none' | 'unclosed' | 'open'
  text: string
  /** UTF-16 offset after the closing delimiter, or zero without one. */
  bodyOffset: number
}

export type FieldPath = readonly (string | number)[]
/** An explicit null value is distinct from removing the field. */
export type FieldEdit = { value: unknown } | { remove: true }
export interface EditResult {
  source: string
  changed: boolean
  error?: string
}

export type FormulaDiagnostic = {
  severity: 'error'
  code: string
  message: string
  path: string
}

export type MarkdownDiagnostic = {
  severity: 'error' | 'warning'
  code: string
  message: string
  line?: number
}

export type LayoutDiagnostic = {
  severity: 'error'
  code: string
  message: string
  source: 'layout'
  location: { line: number }
}

export type ThemeDiagnostic = {
  severity: 'error'
  code: string
  message: string
  path: string
}

export type PaperFormat = 'a4' | 'letter'
export type BuiltinThemeId = 'classic' | 'modern' | 'compact'

/** Maps a 1-based Typst output line to the 1-based Markdown body line it came from. */
export type LineMap = Record<number, number>

/** Layout field types (see `docs/spec/layout-fields.md`). */
export type LayoutFieldType = 'string' | 'text' | 'number' | 'date' | 'boolean' | 'list' | 'object'

export interface LayoutField {
  type: LayoutFieldType
  required: boolean
  label?: string
  help?: string
  default?: unknown
  /** Item fields for `list`. */
  of?: Record<string, LayoutField>;
  /** Nested fields for `object`. */
  fields?: Record<string, LayoutField>;
}

export type LayoutCapability = 'invoice'

export type LayoutDeclaration = {
  /** Core behaviour the layout opts into in its declaration header. */
  capabilities?: LayoutCapability[];
  fields: Record<string, LayoutField>;
  profile: Record<string, LayoutField>;
}

export interface Theme {
  name: string
  logo?: string
  colors: { text: string; accent: string; muted: string }
  fonts: { body: string; heading: string; files?: string[] }
  sizes: { body: number; small: number; h1: number; h2: number; h3: number }
  spacing: { paragraph: number; margin: { top: number; right: number; bottom: number; left: number } }
}

/** Shared layout error code. */
export const INVALID_LAYOUT_FIELDS_CODE = 'invalid-layout-fields'

/** Ids of the built-in layouts. */
export type BuiltinLayoutId = 'plain' | 'letter' | 'proposal' | 'agreement' | 'invoice'

export interface LayoutValidationProblem {
  severity: 'error'
  code: string
  message: string
  source: 'layout'
  location: { field: string }
}

export interface ProfileValidationProblem {
  severity: 'error'
  code: string
  message: string
  /** Top-level profile field such as `iban`, `bic` or `vat_id`. */
  path: string
}

/** A calendar day in the user's time zone, without a conversion to UTC. */
export function localDateString(date: Date = new Date()): string {
  const year = String(date.getFullYear()).padStart(4, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

let activeCore: Core | undefined

/** Install an initialized backend. */
export function installCore(provider: Core): void {
  activeCore = provider
}

export function currentCore(): Core {
  if (!activeCore) throw new Error('The Wisch core has not been initialized')
  return activeCore
}

/** Whether synchronous consumers can call the core already. */
export function isCoreLoaded(): boolean {
  return activeCore !== undefined
}

/** Whether the installed backend answers without a promise (the hosted WASM build). */
export function isSyncCore(): boolean {
  return activeCore?.synchronous === true
}

/** The provider is chosen at build time by `virtual:wisch-core-provider`. */
import { loadCoreProvider } from 'virtual:wisch-core-provider'

let loadingCore: Promise<Core> | undefined

export async function loadCore(): Promise<Core> {
  if (activeCore) return activeCore
  loadingCore ??= loadCoreProvider().then(provider => {
    activeCore ??= provider
    return activeCore
  }, error => {
    // A failed download or missing session is tried again on the next call.
    loadingCore = undefined
    throw error
  })
  return loadingCore
}

export function computeFormulas(data: Record<string, unknown>): Awaitable<{ data: Record<string, unknown>; diagnostics: FormulaDiagnostic[] }> {
  return currentCore().computeFormulas(data)
}

export function markdownToHtml(body: string): Awaitable<string> {
  return currentCore().markdownToHtml(body)
}

export function markdownToTypst(body: string): Awaitable<{ typst: string; diagnostics: MarkdownDiagnostic[]; lineMap: LineMap }> {
  return currentCore().markdownToTypst(body)
}

export function parseLayoutFields(source: string): Awaitable<{ declaration: LayoutDeclaration; diagnostics: LayoutDiagnostic[] }> {
  return currentCore().parseLayoutFields(source)
}

export function builtinLayoutIds(): BuiltinLayoutId[] {
  return currentCore().builtinLayoutIds()
}

export function builtinLayoutSource(id: string): string | null {
  return currentCore().builtinLayoutSource(id)
}

export function builtinThemeIds(): BuiltinThemeId[] {
  return currentCore().builtinThemeIds()
}

export function validateAgainstLayout(declaration: LayoutDeclaration, data: Record<string, unknown>, profile: Record<string, unknown> | null): Awaitable<LayoutValidationProblem[]> {
  return currentCore().validateAgainstLayout(declaration, data, profile)
}

export function validateProfile(profile: Record<string, unknown>): Awaitable<ProfileValidationProblem[]> {
  return currentCore().validateProfile(profile)
}

export function isCalendarDate(value: unknown): Awaitable<boolean> {
  return typeof value === 'string' ? currentCore().isCalendarDate(value) : false
}

export function isBlankDate(value: unknown): Awaitable<boolean> {
  return currentCore().isBlankDate(value)
}

export function withDocumentDates(data: Record<string, unknown>, today: string): Awaitable<Record<string, unknown>> {
  return currentCore().withDocumentDates(data, today)
}

export function parseTheme(source: unknown): Awaitable<{ theme: Theme; diagnostics: ThemeDiagnostic[] }> {
  return currentCore().parseTheme(source)
}

export function builtinTheme(id: BuiltinThemeId): Theme | null {
  return currentCore().builtinTheme(id)
}

export function isBuiltinTheme(id: unknown): id is BuiltinThemeId {
  return currentCore().isBuiltinTheme(id)
}

export function isPaperFormat(value: unknown): value is PaperFormat {
  return currentCore().isPaperFormat(value)
}

export function typstString(value: string): Awaitable<string> {
  return currentCore().typstString(value)
}

export function defaultPaperFormat(): PaperFormat {
  return currentCore().defaultPaperFormat()
}
