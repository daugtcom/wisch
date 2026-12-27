// Check the production assets against the host's 25 MiB limit and verify
// that exactly two WASM modules are shipped, identical to the ones we built and
// precached by the service worker: the engine and the main-thread module.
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
assert.equal(modules.length, 2, `expected two wasm assets; found ${modules.map(file => file.name).join(', ')}`)

const worker = readFileSync('dist/client/sw.js', 'utf8')
const { precache } = JSON.parse(worker.slice(worker.indexOf('{'), worker.indexOf('\n')))

// The main-thread module is fetched on every visit and must never pick up
// Typst: its budget is far below the host's limit.
const budgets = [
  { label: 'engine', directory: 'wasm-pkg', base: 'wisch_core', limit: LIMIT },
  { label: 'main-thread module', directory: 'wasm-pkg-light', base: 'wisch_core_light', limit: 4 * 1024 * 1024 },
]
for (const { label, directory, base, limit } of budgets) {
  const module = modules.find(file => new RegExp(`^${base}_bg-[\\w-]+\\.wasm$`).test(file.name))
  assert.ok(module, `the ${label} is shipped with a content-hashed filename`)
  assert.equal(module.path, join('dist', 'client', 'assets', module.name), `the ${label} is shipped under /assets/`)
  const built = readFileSync(`target/${directory}/${base}_bg.wasm`)
  assert.ok(readFileSync(module.path).equals(built), `the shipped ${label} matches the built module`)
  assert.ok(module.size <= limit, `the ${label} is ${module.size} bytes, over its budget of ${limit}`)
  assert.ok(precache.includes(`/assets/${module.name}`), `the service worker precaches the ${label}`)
  console.log(`${label}: ${module.name}, ${module.size} of ${limit} bytes`)
}
console.log(`no file over ${LIMIT} bytes`)
