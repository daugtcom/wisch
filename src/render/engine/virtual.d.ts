/** Where the engine's WASM is: one URL, or its parts in production. */
declare module 'virtual:wisch-engine-wasm' {
  export const wasmSize: number
  export const wasmUrls: string[]
}

/** The wasm-bindgen glue of `crates/wisch-core/src/wasm.rs`; see that file. */
declare module 'virtual:wisch-engine-glue' {
  export default function init(input: { module_or_path: Uint8Array<ArrayBuffer> }): Promise<unknown>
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
