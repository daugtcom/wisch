import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

const GLUE = 'virtual:wisch-engine-glue'
const WASM = 'virtual:wisch-engine-wasm'
const WASM_URL = `\0${WASM}`

const glue = fileURLToPath(new URL('../target/wasm-pkg/wisch_core.js', import.meta.url))
const wasm = fileURLToPath(new URL('../target/wasm-pkg/wisch_core_bg.wasm', import.meta.url))

let built = false

/**
 * Builds the Rust engine once, at the start of `vite` and `vite build`, and
 * serves it to the app. Changes to Rust code need a restart of the dev server.
 */
export function enginePlugin(): Plugin {
  return {
    name: 'wisch:engine',
    async configResolved() {
      if (built) return
      const { buildWasm } = await import('../scripts/wasm-build.mjs')
      buildWasm()
      built = true
    },
    resolveId(id) {
      if (id === GLUE) return glue
      if (id === WASM) return WASM_URL
    },
    load(id) {
      if (id === WASM_URL) return `export { default } from ${JSON.stringify(`${wasm}?url`)}`
    },
  }
}
