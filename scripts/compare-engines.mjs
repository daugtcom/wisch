// Run the same cases through the TypeScript and the Rust core and compare
// the results. Cases that are meant to differ say why in "differs".
//   node scripts/compare-engines.mjs [cases.json] [--show]
// Exits with 1 when a case differs without a reason.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

const casesFile = process.argv.slice(2).find(arg => !arg.startsWith('--')) ?? 'fixtures/core/compare-cases.json'
const show = process.argv.includes('--show')
const dir = mkdtempSync(join(tmpdir(), 'wisch-compare-'))
const tsOut = join(dir, 'typescript.json')

const rust = JSON.parse(execFileSync('cargo', ['run', '-q', '-p', 'wisch-core', '--example', 'compare', '--', casesFile],
  // Debug builds of ICU4X log missing currency symbols on stderr; show it only on failure.
  { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }))
execFileSync('npx', ['vitest', 'run', '--config', 'scripts/compare.config.mjs'], {
  stdio: ['ignore', 'ignore', 'inherit'],
  env: { ...process.env, COMPARE_CASES: casesFile, COMPARE_OUT: tsOut },
})
const typescript = JSON.parse(readFileSync(tsOut, 'utf8'))

const cases = JSON.parse(readFileSync(casesFile, 'utf8'))
let unexpected = 0
const report = []
cases.forEach((item, index) => {
  const same = isDeepStrictEqual(typescript[index], rust[index])
  const label = `${item.name}`
  if (same) {
    console.log(`same      ${label}${item.differs ? '  (listed as different; now the same)' : ''}`)
  } else if (item.differs) {
    console.log(`differs   ${label}  — ${item.differs}`)
  } else {
    unexpected++
    console.log(`DIFFERENT ${label}`)
  }
  if (!same && (show || !item.differs)) {
    console.log(`  TypeScript: ${JSON.stringify(typescript[index]).slice(0, 1500)}`)
    console.log(`  Rust:       ${JSON.stringify(rust[index]).slice(0, 1500)}`)
  }
  report.push({ name: item.name, typescript: typescript[index], rust: rust[index] })
})
writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2))
console.log(`\n${cases.length} cases, ${unexpected} unexpected differences. Full results: ${join(dir, 'report.json')}`)
process.exit(unexpected ? 1 : 0)
