import type { Plugin } from 'vite'
import { buildWasmModule, wasmModules, type WasmVariant } from '../scripts/wasm-build.mjs'

const MODULES: Record<string, WasmVariant> = {
  engine: 'engine',
  'light-engine': 'light',
  'storage-contract': 'contract',
}
const ID = /^\0?virtual:wisch-(engine|light-engine|storage-contract)-(glue|wasm)$/

const built = new Set<WasmVariant>()

function build(variant: WasmVariant) {
  if (built.has(variant)) return
  buildWasmModule(variant)
  built.add(variant)
}

/**
 * Builds the Rust modules and serves them to the app: the engine and the
 * main-thread module once, at the start of `vite` and `vite build`. With `lazy`
 * each module is only built when something imports it, as the tests do. Changes
 * to Rust code need a restart of the dev server.
 */
export function enginePlugin({ lazy = false } = {}): Plugin {
  return {
    name: 'wisch:engine',
    configResolved() {
      if (lazy) return
      build('engine')
      build('light')
    },
    resolveId(id) {
      const match = ID.exec(id)
      if (!match) return
      const variant = MODULES[match[1]]
      build(variant)
      const { out, name } = wasmModules[variant]
      return match[2] === 'glue' ? `${out}/${name}.js` : `\0${id.replace(/^\0/, '')}`
    },
    load(id) {
      const match = ID.exec(id)
      if (!match || match[2] !== 'wasm') return
      const { out, name } = wasmModules[MODULES[match[1]]]
      return `export { default } from ${JSON.stringify(`${out}/${name}_bg.wasm?url`)}`
    },
  }
}
