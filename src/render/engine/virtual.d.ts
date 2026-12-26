/** The engine's WASM URL, content-hashed in production. */
declare module 'virtual:wisch-engine-wasm' {
  const url: string
  export default url
}

/** The wasm-bindgen glue of `crates/wisch-core/src/wasm.rs`; see that file. */
declare module 'virtual:wisch-engine-glue' {
  export default function init(input: { module_or_path: string }): Promise<unknown>
  export function workspaceIdentity(parts: Uint8Array[]): string
  export class Engine {
    constructor(fonts: Uint8Array[])
    run(paths: string[], files: Map<string, Uint8Array | null>, path: string, source: string, locale: string, today: string, render: boolean): {
      report: string
      pdf: Uint8Array | undefined
      free(): void
    }
  }
}
