declare module 'virtual:wisch-rust-engine' {
  /** Undefined unless the build includes the Rust engine. */
  export const createRustEngine: (() => import('./preview').RustEngine) | undefined
}

/** The wasm-bindgen glue of `crates/wisch-core/src/wasm.rs`; see that file. */
declare module 'virtual:wisch-rust-glue' {
  export default function init(): Promise<unknown>
  export class Engine {
    constructor(fonts: Uint8Array[])
    check(files: Map<string, Uint8Array>, path: string, source: string, locale: string, today: string): string
    render(files: Map<string, Uint8Array>, path: string, source: string, locale: string, today: string): Uint8Array
  }
}
