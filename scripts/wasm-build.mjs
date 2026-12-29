// Build the WASM modules of the web app from wisch-core:
//   engine    target/wasm-pkg           checks and typesets in a worker
//   light     target/wasm-pkg-light     without Typst, for the main thread
//   contract  target/wasm-pkg-contract  light, plus exports for browser tests
// Needs the Rust target wasm32-unknown-unknown and wasm-bindgen (same version
// as in Cargo.lock) on PATH or in WASM_BINDGEN; mise puts the version pinned in
// mise.toml on PATH. wasm-opt comes from the binaryen dev dependency, or from
// WASM_OPT.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const directory = name => fileURLToPath(new URL(`../target/${name}`, import.meta.url))
// A panic in the main-thread modules cannot be undone, but a fresh instance can
// replace the broken one; `__wbg_reset_state` does that.
const light = ['--experimental-reset-state-function']
export const wasmModules = {
  engine: { out: directory('wasm-pkg'), name: 'wisch_core', cargo: [], bindgen: [] },
  light: { out: directory('wasm-pkg-light'), name: 'wisch_core_light', cargo: ['--no-default-features'], bindgen: light },
  contract: {
    out: directory('wasm-pkg-contract'), name: 'wisch_core_contract',
    cargo: ['--no-default-features', '--features', 'storage-contract'], bindgen: light,
  },
}
export const wasmPackage = wasmModules.engine.out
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

export function buildWasmModule(variant) {
  const { out, name, cargo, bindgen } = wasmModules[variant]
  // Build into a temporary folder and swap it in at the end, so a dev server
  // or browser never sees a half-written module while this runs.
  const temp = `${out}.build-${process.pid}`
  rmSync(temp, { recursive: true, force: true })
  run('cargo', ['build', '--locked', '-p', 'wisch-core', '--target', 'wasm32-unknown-unknown', '--profile', 'wasm', ...cargo])
  run(checkedBindgen(), ['--target', 'web', '--out-dir', temp, '--out-name', name, ...bindgen,
    'target/wasm32-unknown-unknown/wasm/wisch_core.wasm'])
  // Cargo already optimizes for size. Strip metadata after wasm-bindgen.
  const binary = `${temp}/${name}_bg.wasm`
  run(process.env.WASM_OPT ?? `${root}/node_modules/.bin/wasm-opt`, ['-O0', '--strip-debug', '--strip-producers', '--enable-bulk-memory',
    '--enable-nontrapping-float-to-int', '--enable-sign-ext', '--enable-multivalue', '--enable-reference-types',
    '--enable-mutable-globals', binary, '-o', binary])
  const old = `${out}.old-${process.pid}`
  rmSync(old, { recursive: true, force: true })
  if (existsSync(out)) renameSync(out, old)
  renameSync(temp, out)
  rmSync(old, { recursive: true, force: true })
}

/** Build the modules the app ships. */
export function buildWasm() {
  buildWasmModule('engine')
  buildWasmModule('light')
}
