// History and workspace ZIPs across both cores, with real files.
//
//   npx vitest run --config scripts/interop.config.mjs
//
// "TypeScript writes" builds fixtures/core/interop/typescript/ (a folder
// with documents and .wisch/history), typescript.zip and the expected
// reading in typescript-expected.json; crates/wisch-core/tests/interop.rs
// reads them. That Rust test writes target/interop/rust/ the same way, and
// "TypeScript reads what Rust wrote" checks it here, so run cargo test
// first.
import { expect, test } from 'vitest'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, cpSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { nodeFolder } from './node-folder.mjs'
import {
  listEntries, pruneEntries, readEntry, recordEntry, renameDocumentHistory,
} from '../src/core/history'
import { compareEntries } from '../src/core/history/compare'
import { importWorkspaceZip } from '../src/core/workspace-zip'
import { MemoryWorkspace } from '../src/core/storage/memory'

const out = 'fixtures/core/interop'
const at = iso => new Date(iso)

async function record(provider, path, source, kind, iso, extra = {}) {
  const result = await recordEntry(provider, path, source, { kind, now: at(iso), ...extra })
  expect(result.ok, JSON.stringify(result)).toBe(true)
  return result.value
}

/** What the other core must read back: entries, sources, a comparison and every file. */
async function describeWorkspace(provider, documents) {
  const described = {}
  for (const path of documents) {
    const listed = await listEntries(provider, path)
    expect(listed.ok).toBe(true)
    const entries = listed.value
    const sources = {}
    for (const entry of entries) {
      const read = await readEntry(provider, path, entry.id)
      expect(read.ok).toBe(true)
      sources[entry.id] = read.value
    }
    const oldest = entries[entries.length - 1].id
    const newest = entries[0].id
    const compared = await compareEntries(provider, path, oldest, newest)
    described[path] = { entries, sources, compare: { from: oldest, to: newest, result: compared } }
  }
  const files = {}
  const listed = await provider.list()
  for (const entry of listed.value) {
    if (entry.kind !== 'file') continue
    const read = await provider.read(entry.path)
    files[entry.path] = Buffer.from(read.value.bytes).toString('base64')
  }
  return { documents: described, files }
}

test('TypeScript writes history and a workspace ZIP', async () => {
  const root = join(out, 'typescript')
  rmSync(root, { recursive: true, force: true })
  mkdirSync(root, { recursive: true })
  const provider = nodeFolder(root)
  const write = (path, text) => provider.write(path, new TextEncoder().encode(text))

  const response = 'bids/2026-12-stadt-wien/response.md'
  const v1 = '---\ntitle: Angebot\nterm_months: 12\n---\n# Angebot\n\nSehr geehrte Damen und Herren,\n'
  const v2 = v1.replace('term_months: 12', 'term_months: 24').replace('Herren,', 'Herren, wir bieten an:')
  const v3 = '\uFEFF' + v2.replaceAll('\n', '\r\n') + 'Grüße 😀\r\n'
  await write(response, v3)
  await record(provider, response, v1, 'created', '2026-12-01T09:00:00.000Z')
  await record(provider, response, v1, 'idle', '2026-12-01T09:10:00.000Z') // skipped: unchanged
  await record(provider, response, v2, 'agent-edit', '2026-12-02T10:00:00.000Z')
  await record(provider, response, v2, 'export', '2026-12-02T10:00:01.000Z') // skipped
  await record(provider, response, v2, 'named', '2026-12-03T08:00:00.000Z', { name: 'Entwurf für Prüfung' })
  await record(provider, response, v2, 'named', '2026-12-03T08:00:00.000Z', { name: 'Same second' })
  await record(provider, response, v3, 'sent', '2026-12-04T12:30:00.000Z', { note: 'Sent to Stadt Wien' })
  await record(provider, response, v3, 'idle', '2026-12-05T07:00:00.123Z') // skipped

  const muller = 'Angebot Müller.md'
  await write(muller, 'Hallo Herr Müller\n')
  await record(provider, muller, 'Hallo\n', 'created', '2026-11-01T09:00:00.000Z')
  await record(provider, muller, 'Hallo Herr Müller\n', 'agent-edit', '2026-11-02T09:00:00.000Z')

  await write('archive/renamed.md', '# Moved\n')
  await record(provider, 'old/name.md', '# Before the move\n', 'created', '2026-10-01T09:00:00.000Z')
  await record(provider, 'old/name.md', '# Moved\n', 'named', '2026-10-02T09:00:00.000Z', { name: 'Before moving' })
  expect(await renameDocumentHistory(provider, 'old/name.md', 'archive/renamed.md')).toEqual({ ok: true, value: true })

  await write('pruned.md', 'week 3\n')
  for (const [i, iso] of ['2024-01-01T10:00:00.000Z', '2024-01-02T10:00:00.000Z', '2024-01-10T10:00:00.000Z'].entries()) {
    await record(provider, 'pruned.md', `week ${i + 1}\n`, 'idle', iso)
  }
  const pruned = await pruneEntries(provider, 'pruned.md', at('2026-12-21T12:00:00.000Z'))
  expect(pruned.ok && pruned.value.removed.length).toBe(1)

  const described = await describeWorkspace(provider, [response, muller, 'archive/renamed.md', 'pruned.md'])
  writeFileSync(join(out, 'typescript-expected.json'), JSON.stringify(described, null, 2) + '\n')

  // ZIP stores local DOS time, not UTC. Local midnight gives every timezone
  // the same bytes; Date.UTC would differ by the host's UTC offset.
  const files = Object.fromEntries(Object.entries(described.files)
    .map(([path, base64]) => [path, [new Uint8Array(Buffer.from(base64, 'base64')), { mtime: new Date(2026, 11, 21) }]]))
  writeFileSync(join(out, 'typescript.zip'), zipSync(files))
})

test('TypeScript reads what Rust wrote', async () => {
  const root = 'target/interop/rust'
  expect(existsSync(root), 'run cargo test --workspace first').toBe(true)
  const expected = JSON.parse(readFileSync('target/interop/rust-expected.json', 'utf8'))

  // Work on a copy: the TypeScript core adds an entry at the end.
  const copy = mkdtempSync(join(tmpdir(), 'wisch-interop-'))
  cpSync(root, copy, { recursive: true })
  const provider = nodeFolder(copy)
  const actual = await describeWorkspace(provider, Object.keys(expected.documents))
  expect(actual.documents).toEqual(expected.documents)
  expect(actual.files).toEqual(expected.files)

  // The TypeScript core can go on writing the history Rust started.
  for (const path of Object.keys(expected.documents)) {
    const entry = await record(provider, path, `TypeScript added to ${path}\n`, 'named', '2030-01-01T09:00:00.000Z', { name: 'From TypeScript' })
    const listed = await listEntries(provider, path)
    expect(listed.value[0].id).toBe(entry.id)
    expect(listed.value.length).toBe(expected.documents[path].entries.length + 1)
  }
  rmSync(copy, { recursive: true, force: true })

  // The Rust ZIP unpacks to the same files.
  const target = new MemoryWorkspace()
  const imported = await importWorkspaceZip(target.open(), new Uint8Array(readFileSync('target/interop/rust.zip')))
  expect(imported.ok).toBe(true)
  expect(imported.rejected).toEqual([])
  for (const [path, base64] of Object.entries(expected.files)) {
    const read = await target.open().read(path)
    expect(read.ok, path).toBe(true)
    expect(Buffer.from(read.value.bytes).toString('base64'), path).toBe(base64)
  }
})
