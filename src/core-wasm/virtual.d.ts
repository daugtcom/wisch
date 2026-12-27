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
  export function compute_formulas(input: string): string
  export function markdown_to_html(body: string): string
  export function markdown_to_typst(body: string): string
  export function parse_layout_fields(source: string): string
  export function builtin_layout_ids(): string
  export function builtin_layout_source(id: string): string | undefined
  export function validate_layout_fields(declaration: string, data: string, profile: string): string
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
}
