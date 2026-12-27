/** Only for the browser tests: the main-thread module with `JsStorage` handed back to JavaScript. */
declare module 'virtual:wisch-storage-contract-wasm' {
  const url: string
  export default url
}

declare module 'virtual:wisch-storage-contract-glue' {
  export default function init(input: { module_or_path: string }): Promise<unknown>
  // oxlint-disable-next-line no-underscore-dangle -- wasm-bindgen's name
  export function __wbg_reset_state(): void
  export function workspaceIdentity(parts: Uint8Array[]): string
  /** Panics. */
  export function trap(): void
  /** Typed by its test: an ambient module cannot import the provider's types. */
  export const StorageBridge: new (provider: object) => unknown
}
