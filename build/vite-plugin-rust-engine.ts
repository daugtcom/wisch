import { statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'
import { partUrlsFunction, wasmPartCount } from './vite-plugin-split-wasm.ts'

const ENGINE = 'virtual:wisch-rust-engine'
const GLUE = 'virtual:wisch-rust-glue'
const WASM = 'virtual:wisch-rust-wasm'
const DISABLED = `\0${ENGINE}-disabled`
const PARTS = `\0${WASM}`

const client = fileURLToPath(new URL('../src/render/rust/client.ts', import.meta.url))
const glue = fileURLToPath(new URL('../target/wasm-pkg/wisch_core.js', import.meta.url))
const wasm = fileURLToPath(new URL('../target/wasm-pkg/wisch_core_bg.wasm', import.meta.url))

let built = false

/**
 * The experimental Rust engine, only in builds with `WISCH_RUST_ENGINE=1`, so
 * a normal build needs no Rust toolchain and ships none of it. Building once
 * at startup covers both `vite` and `vite build`; Rust changes need a restart.
 */
export function rustEnginePlugin(): Plugin {
  const enabled = process.env.WISCH_RUST_ENGINE === '1'
  let isBuild = false
  return {
    name: 'wisch:rust-engine',
    async configResolved(config) {
      isBuild = config.command === 'build'
      if (!enabled || built) return
      const { buildWasm } = await import('../scripts/wasm-build.mjs')
      buildWasm()
      built = true
    },
    resolveId(id) {
      if (id === ENGINE) return enabled ? client : DISABLED
      if (id === GLUE && enabled) return glue
      if (id === WASM && enabled) return PARTS
    },
    load(id) {
      if (id === DISABLED) return 'export const createRustEngine = undefined'
      if (id !== PARTS) return
      const size = statSync(wasm).size
      const count = isBuild ? wasmPartCount(wasm, size) : 1
      return [
        `import url from ${JSON.stringify(`${wasm}?url`)}`,
        `export const wasmSize = ${size}`,
        `export const wasmUrls = (${partUrlsFunction(count)})(url)`,
      ].join('\n')
    },
  }
}
