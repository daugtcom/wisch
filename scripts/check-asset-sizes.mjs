// Check a production build: every file leaves room under the host's 25 MiB
// limit, and the engine is there in parts that add up to the module that was
// built, with no other engine beside it.
//   npm run build && node scripts/check-asset-sizes.mjs
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const LIMIT = 20 * 1024 * 1024
const files = readdirSync('dist/client', { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => ({ name: entry.name, path: join(entry.parentPath, entry.name), size: statSync(join(entry.parentPath, entry.name)).size }))

for (const { name, size } of files) assert.ok(size <= LIMIT, `${name} is ${size} bytes, over ${LIMIT}`)

// The hosted website never talks to a local server: `wisch ui` stays in its own build.
const adapter = files.filter(file => file.name.endsWith('.js') && /wisch:ui-token|x-wisch-tag/.test(readFileSync(file.path, 'utf8')))
assert.deepEqual(adapter.map(file => file.name), [], 'the local storage adapter is not shipped')

const parts = files.filter(file => /^wisch_core_bg-.*\.wasm\.part\d+$/.test(file.name))
const total = parts.reduce((sum, part) => sum + part.size, 0)
const built = statSync('target/wasm-pkg/wisch_core_bg.wasm').size
assert.ok(parts.length > 1, 'the engine is split into parts')
const other = files.filter(file => file.name.includes('.wasm') && !parts.includes(file))
assert.deepEqual(other.map(file => file.name), [], 'no second engine is shipped')
assert.equal(total, built, 'the parts add up to the built module')
console.log(`engine: ${total} bytes in ${parts.length} parts; no file over ${LIMIT} bytes`)
