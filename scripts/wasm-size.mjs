// Build the browser engine and print its download size next to the
// current Typst engine. See wasm-build.mjs for the tools it needs.
//   node scripts/wasm-size.mjs
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import { buildWasm, wasmPackage as out } from './wasm-build.mjs'

buildWasm()

function sizes(path) {
  const raw = readFileSync(path)
  const gzip = gzipSync(raw, { level: 9 }).length
  const brotli = brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }).length
  return { raw: raw.length, gzip, brotli }
}

const current = createRequire(import.meta.url)
  .resolve('@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm')
console.table({
  'Rust core': sizes(`${out}/wisch_core_bg.wasm`),
  'Rust core glue': sizes(`${out}/wisch_core.js`),
  'Typst engine today': sizes(current),
})
