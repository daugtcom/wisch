// Build the browser modules and print their download sizes.
// See wasm-build.mjs for the tools it needs.
//   node scripts/wasm-size.mjs
import { readFileSync } from 'node:fs'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import { buildWasm, wasmModules } from './wasm-build.mjs'

buildWasm()

function sizes(path) {
  const raw = readFileSync(path)
  const gzip = gzipSync(raw, { level: 9 }).length
  const brotli = brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }).length
  return { raw: raw.length, gzip, brotli }
}

const { engine, light } = wasmModules
console.table({
  'Rust core': sizes(`${engine.out}/${engine.name}_bg.wasm`),
  'Rust core glue': sizes(`${engine.out}/${engine.name}.js`),
  'Main-thread core': sizes(`${light.out}/${light.name}_bg.wasm`),
  'Main-thread core glue': sizes(`${light.out}/${light.name}.js`),
})
