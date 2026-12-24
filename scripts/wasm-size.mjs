// Build the browser engine and print its download size next to the
// current Typst engine. Needs wasm-bindgen (same version as in Cargo.lock)
// and wasm-opt from binaryen on PATH, or in WASM_BINDGEN and WASM_OPT.
//   node scripts/wasm-size.mjs
import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'

const run = (command, args) => execFileSync(command, args, { stdio: 'inherit' })
const out = 'target/wasm-pkg'

run('cargo', ['build', '--locked', '-p', 'wisch-core', '--target', 'wasm32-unknown-unknown', '--profile', 'wasm'])
rmSync(out, { recursive: true, force: true })
run(process.env.WASM_BINDGEN ?? 'wasm-bindgen', ['--target', 'web', '--out-dir', out,
  'target/wasm32-unknown-unknown/wasm/wisch_core.wasm'])
// Only strip names: -Oz makes the file smaller but compress worse.
run(process.env.WASM_OPT ?? 'wasm-opt', ['-O0', '--strip-debug', '--strip-producers', '--enable-bulk-memory',
  '--enable-nontrapping-float-to-int', '--enable-sign-ext', '--enable-multivalue', '--enable-reference-types',
  '--enable-mutable-globals', `${out}/wisch_core_bg.wasm`, '-o', `${out}/wisch_core_bg.wasm`])

function sizes(path) {
  const raw = readFileSync(path)
  const gzip = gzipSync(raw, { level: 9 }).length
  const brotli = brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }).length
  return { raw: raw.length, gzip, brotli }
}

const current = createRequire(import.meta.url)
  .resolve('@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm')
console.table({ 'Rust core': sizes(`${out}/wisch_core_bg.wasm`), 'Typst engine today': sizes(current) })
