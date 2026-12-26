// Check the production assets against the host's 25 MiB limit and verify
// that exactly one engine is shipped, identical to the module we built.
//   npm run build && node scripts/check-asset-sizes.mjs
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const LIMIT = 25 * 1024 * 1024
const files = readdirSync('dist/client', { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => ({ name: entry.name, path: join(entry.parentPath, entry.name), size: statSync(join(entry.parentPath, entry.name)).size }))

for (const { name, size } of files) assert.ok(size <= LIMIT, `${name} is ${size} bytes, over ${LIMIT}`)

// The hosted website never talks to a local server: `wisch ui` stays in its own build.
const adapter = files.filter(file => file.name.endsWith('.js') && /wisch:ui-token|x-wisch-tag/.test(readFileSync(file.path, 'utf8')))
assert.deepEqual(adapter.map(file => file.name), [], 'the local storage adapter is not shipped')

const modules = files.filter(file => file.name.includes('.wasm'))
assert.equal(modules.length, 1, `expected one wasm asset; found ${modules.map(file => file.name).join(', ')}`)
const [engine] = modules
assert.match(engine.name, /^wisch_core_bg-[\w-]+\.wasm$/, 'the engine filename is content-hashed')
assert.equal(engine.path, join('dist', 'client', 'assets', engine.name), 'the engine is shipped under /assets/')
const built = readFileSync('target/wasm-pkg/wisch_core_bg.wasm')
assert.ok(readFileSync(engine.path).equals(built), 'the shipped engine matches the built module')
console.log(`engine: ${engine.name}, ${engine.size} bytes; no file over ${LIMIT} bytes`)
