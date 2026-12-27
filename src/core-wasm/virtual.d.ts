/** The URL of the main-thread module, content-hashed in production. */
declare module 'virtual:wisch-light-engine-wasm' {
  const url: string
  export default url
}

/** The wasm-bindgen glue of the main-thread module: wisch-core without Typst. */
declare module 'virtual:wisch-light-engine-glue' {
  export default function init(input: { module_or_path: string }): Promise<unknown>
  export function workspaceIdentity(parts: Uint8Array[]): string
  /** Replaces the instance, after a panic has left it unusable. */
  // oxlint-disable-next-line no-underscore-dangle -- wasm-bindgen's name
  export function __wbg_reset_state(): void
}
