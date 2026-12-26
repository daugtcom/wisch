// Build the browser engine into target/wasm-pkg. Needs the Rust target
// wasm32-unknown-unknown and wasm-bindgen (same version as in Cargo.lock) on
// PATH or in WASM_BINDGEN; mise puts the version pinned in mise.toml on PATH. wasm-opt comes from the binaryen dev dependency,
// or from WASM_OPT.
import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
export const wasmPackage = fileURLToPath(new URL('../target/wasm-pkg', import.meta.url))
const run = (command, args) => execFileSync(command, args, { cwd: root, stdio: 'inherit' })

// A different CLI version fails late with a schema error, so compare up front.
function checkedBindgen() {
  const command = process.env.WASM_BINDGEN ?? 'wasm-bindgen'
  const lock = readFileSync(new URL('../Cargo.lock', import.meta.url), 'utf8')
  const wanted = /name = "wasm-bindgen"\r?\nversion = "([^"]+)"/.exec(lock)[1]
  const found = execFileSync(command, ['--version'], { cwd: root, encoding: 'utf8' }).trim().split(' ')[1]
  if (found !== wanted) {
    throw new Error(`${command} is version ${found}, but Cargo.lock needs ${wanted}. `
      + 'Run `mise run setup:wasm`, then build with `mise run build` (mise.toml must pin the same version).')
  }
  return command
}

export function buildWasm() {
  run('cargo', ['build', '--locked', '-p', 'wisch-core', '--target', 'wasm32-unknown-unknown', '--profile', 'wasm'])
  rmSync(wasmPackage, { recursive: true, force: true })
  run(checkedBindgen(), ['--target', 'web', '--out-dir', wasmPackage,
    'target/wasm32-unknown-unknown/wasm/wisch_core.wasm'])
  // Cargo already optimizes for size. Strip metadata after wasm-bindgen.
  const binary = `${wasmPackage}/wisch_core_bg.wasm`
  run(process.env.WASM_OPT ?? `${root}/node_modules/.bin/wasm-opt`, ['-O0', '--strip-debug', '--strip-producers', '--enable-bulk-memory',
    '--enable-nontrapping-float-to-int', '--enable-sign-ext', '--enable-multivalue', '--enable-reference-types',
    '--enable-mutable-globals', binary, '-o', binary])
}
