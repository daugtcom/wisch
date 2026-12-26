// Check the browser engine built by scripts/wasm-size.mjs: deeply nested
// input gets a normal problem, and the same engine keeps working after it.
//   node scripts/wasm-size.mjs && node scripts/wasm-check.mjs
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { initSync, Engine, workspaceIdentity } from '../target/wasm-pkg/wisch_core.js'

initSync({ module: readFileSync('target/wasm-pkg/wisch_core_bg.wasm') })
// Match the native test vector for a path, file ID, and creation time.
const file = Uint8Array.of(2, 0, 0, 0, 0, 0, 0, 0)
const created = new Uint8Array(16)
new DataView(created.buffer).setUint32(0, 3_000_000_000, true)
assert.equal(workspaceIdentity([new TextEncoder().encode('docs'), file, created]), '9a3b212dd0d8ecc4ff6ada94ad8624c8')

const names = ['Inter', 'Literata', 'Manrope'].flatMap(family => [`${family}-Regular.ttf`, `${family}-Bold.ttf`])
const engine = new Engine(names.map(name => new Uint8Array(readFileSync(`src/render/fonts/${name}`))))
// The workspace is empty: answer every request with "no such file".
const files = new Map()
function run(source, render = false) {
  for (;;) {
    const output = engine.run([], files, 'doc.md', source, 'en-GB', '2026-12-21', render)
    const report = JSON.parse(output.report)
    if (report.missing.length === 0) return { ...report, pdf: output.pdf }
    for (const path of report.missing) files.set(path, null)
  }
}
const check = run

const plain = '# Offer\n\nTotal: {{ total }}\n'
const deep = {
  quotes: '> '.repeat(5000) + 'x',
  lists: '- '.repeat(5000) + 'x',
  emphasis: '*'.repeat(5000) + 'x' + '*'.repeat(5000),
  containers: ':::signatures\n'.repeat(2000) + 'x\n' + ':::\n'.repeat(2000),
  links: '['.repeat(5000) + 'x' + '](u)'.repeat(5000),
  conditions: '{% if true %}'.repeat(5000) + 'x' + '{% endif %}'.repeat(5000),
  yaml: '---\na: ' + '['.repeat(5000) + ']'.repeat(5000) + '\n---\nx',
}
for (const [name, source] of Object.entries(deep)) {
  const result = check(source)
  assert.equal(result.canExport, false, name)
  const after = check(`---\ntotal: 5\n---\n${plain}`)
  assert.equal(after.canExport, true, `${name}: the engine still works afterwards`)
  console.log(`${name}: ${result.diagnostics.map(d => d.code).join(', ')}; the engine still works`)
}
const { pdf } = run(`---\ntotal: 5\n---\n${plain}`, true)
assert.ok(pdf.length > 1000, 'renders a PDF')
console.log(`rendered a PDF of ${pdf.length} bytes`)
