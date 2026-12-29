// Check that the `wisch ui` build carries no WASM and does not reference the
// hosted WASM backend or engine worker:
//   npm run build:ui && node scripts/check-ui-assets.mjs
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const files = readdirSync('dist-ui/client', { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => ({ name: entry.name, path: join(entry.parentPath, entry.name), size: statSync(join(entry.parentPath, entry.name)).size }))

const wasm = files.filter(file => /\.wasm$/i.test(file.name))
assert.deepEqual(wasm.map(file => file.name), [], 'the ui build must not contain WASM assets')

const bundlerMarkers = /virtual:wisch-(light-engine|engine)-(glue|wasm)|wisch_core_light|wisch_core_bg-|engine\.worker/
const references = files
  .filter(file => /\.(js|mjs|html)$/.test(file.name))
  .filter(file => bundlerMarkers.test(readFileSync(file.path, 'utf8')))
assert.deepEqual(references.map(file => file.name), [], 'the ui build references a WASM backend or engine worker')

console.log(`${files.length} files in dist-ui/client, no WASM assets`)
