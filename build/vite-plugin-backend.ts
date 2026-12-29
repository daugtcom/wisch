import type { Plugin } from 'vite'
import { fileURLToPath } from 'node:url'

const fromRoot = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url))

/**
 * Chooses the core and engine backends at build time. The hosted website gets
 * the WASM providers; `vite build --mode ui` gets the HTTP providers and never
 * resolves a `virtual:wisch-*-engine-*` module or emits a WASM asset.
 */
export function backendPlugin(ui: boolean): Plugin {
  return {
    name: 'wisch:backend',
    enforce: 'pre',
    resolveId(id) {
      if (id === 'virtual:wisch-core-provider') {
        return fromRoot(ui ? 'src/core-wasm/http-provider.ts' : 'src/core-wasm/wasm-provider.ts')
      }
      if (id === 'virtual:wisch-engine-provider') {
        return fromRoot(ui ? 'src/render/engine/http-client.ts' : 'src/render/engine/client.ts')
      }
    },
  }
}
