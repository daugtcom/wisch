/** The core backend chosen at build time (WASM on the hosted site, HTTP in `wisch ui`). */
declare module 'virtual:wisch-core-provider' {
  export function loadCoreProvider(): Promise<import('./index').Core>
}

/** The engine backend chosen at build time (worker WASM on the hosted site, HTTP in `wisch ui`). */
declare module 'virtual:wisch-engine-provider' {
  export function createEngine(onReadyChange?: (ready: boolean) => void): import('../render/engine/workspace').Engine
}

/** The URL of the main-thread module, content-hashed in production. */
declare module 'virtual:wisch-light-engine-wasm' {
  const url: string
  export default url
}

/** The wasm-bindgen glue of the main-thread module: wisch-core without Typst. */
declare module 'virtual:wisch-light-engine-glue' {
  export default function init(input: { module_or_path: string }): Promise<unknown>
  export function initSync(input: { module: BufferSource }): unknown
  // oxlint-disable-next-line no-underscore-dangle -- wasm-bindgen's name
  export function __wbg_reset_state(): void

  export function workspaceIdentity(parts: Uint8Array[]): string
  export function classifyFile(path: string): string
  export class WorkspaceIndex {
    load(entries: string): void
    apply(events: string): boolean
    setSettings(text: string | null): void
    snapshot(): string
    resolve(kind: string, name: string): string
  }
  export class DocumentTracker {
    constructor(path: string, files: string)
    free(): void
    path(): string
    baseVersionTag(): string | undefined
    savedSource(): string | undefined
    isDirty(): boolean
    edit(source: string): void
    confirmTag(tag: string): void
    duplicate(): DocumentTracker
    apply(events: string, files: string): string
    save(source: string, files: string): string
    resolveConflict(choice: string, mine: string | null | undefined, files: string): string
  }
  export function history_entries(document: string, files: string): string
  export function history_entry_path(document: string, id: string, files: string): string
  export function compare_sources(before: string, after: string, file: string): string
  export function recordEntry(document: string, source: string, options: string, files: string): string
  export function renameDocumentHistory(from: string, to: string, files: string): string
  export function pruneEntries(document: string, options: string, files: string): string
  export function restoreEntry(document: string, id: string, options: string, files: string): string
  export function restoreField(document: string, id: string, options: string, files: string): string
  export function restoreTextChanges(document: string, id: string, options: string, files: string): string
  export function createFromTemplate(templateId: string, target: string, files: string): string
  export function duplicateDocument(source: string, target: string, files: string): string
  export function saveAsTemplate(document: string, templateId: string, files: string): string
  export function moveDocument(from: string, to: string, options: string, entries: string, files: string): string
  export function renameEntity(kind: string, oldName: string, newName: string, updateReferences: boolean, entries: string, files: string): string
  export function remove_template_field(source: string): string
  export function parse_document(source: string, file: string): string
  export function frontmatter_region(source: string): string
  export function frontmatter_field_line(source: string, field: string): number | undefined
  export function set_frontmatter_field(source: string, path: string, value?: string): string
  export function replace_frontmatter(source: string, yaml: string): string
  export function get_frontmatter_field(data: string, path: string): string
  export function format_frontmatter_scalar(value: string): string
  export function document_settings(data: string): string
  export function resolve_settings(input: string): string
  export function record_settings(source: string, file: string, active: string): string
  export function set_template_field(source: string, id: string): string
  export function compute_formulas(input: string): string
  export function markdown_to_html(body: string): string
  export function markdown_to_typst(body: string): string
  export function parse_layout_fields(source: string): string
  export function builtin_layout_ids(): string
  export function builtin_layout_source(id: string): string | undefined
  export function validate_layout_fields(declaration: string, data: string, profile: string): string
  export function validate_profile(profile: string): string
  export function default_theme(): string
  export function typst_string(value: string): string
  export function builtin_theme_ids(): string
  export function parse_theme(source: string): string
  export function is_builtin_theme(id: string): boolean
  export function builtin_theme(id: string): string | undefined
  export function typst_paper(format: string): string
  export function is_calendar_date(value: string): boolean
  export function is_blank_date(value: string): boolean
  export function with_document_dates(data: string, now: string): string
  export function paper_formats(): string
  export function default_paper_format(): string
  export function is_paper_format(value: string): boolean
  export function agentToolSchemas(): string
  export function agentCommand(name: string, input: string, options: string, entries: string, files: string): string
  export function agentAnalyze(options: string, entries: string, files: string): string
  export function agentDocumentPath(input: string): string
  export function agentsMdPath(): string
  export function agentsMdMarker(): string
  export function agentsFormatGuide(): string
  export function agentsMdContent(guide?: string): string
  export function agentFenceFor(content: string, language: string): string
  export function buildCopyForAiText(input: string): string
  export function extractMarkdownFromAiAnswer(answer: string): string
  export function writeAgentsMd(content: string, files: string): string
  export function collectCopyForAiText(files: string, documentPath: string, source: string, supplied: string): string
}
