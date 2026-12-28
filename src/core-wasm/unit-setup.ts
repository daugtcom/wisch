import { readFileSync } from 'node:fs'
import { initSync } from 'virtual:wisch-light-engine-glue'
import { loadCore } from './index'

// Node's fetch cannot load Vite's browser asset URL. Initialize the same real
// WASM bytes synchronously before any unit test calls the facade.
initSync({ module: readFileSync('target/wasm-pkg-light/wisch_core_light_bg.wasm') })
await loadCore()
