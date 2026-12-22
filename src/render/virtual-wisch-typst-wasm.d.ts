declare module 'virtual:wisch-typst-wasm' {
  export const wasmSize: number
  /**
   * Given the URL of the Typst compiler WASM asset, returns the URLs holding
   * its bytes: the single asset in development, or one URL per split part in
   * production builds that exceed the hosting file-size limit.
   */
  export default function typstWasmPartUrls(wasmUrl: string): string[]
}
