import { describe, expect, it } from 'vitest'
import { MemoryWorkspace } from '../storage/memory'
import { exportWorkspaceZip, importWorkspaceZip, type WorkspaceZipImportResult } from './index'
import { readText } from '../storage/provider'
import { zipSync } from 'fflate'

/** Convert a content value to Uint8Array. */
function toBytes(content: Uint8Array | string): Uint8Array {
  return typeof content === 'string' ? new TextEncoder().encode(content) : content
}

/** Create a ZIP archive from a record of path → content. */
function makeZip(files: Record<string, Uint8Array | string>): Uint8Array {
  const converted: Record<string, Uint8Array> = {}
  for (const [path, content] of Object.entries(files)) {
    converted[path] = toBytes(content)
  }
  return zipSync(converted)
}

/** A workspace with nested folders, binary files and .wisch/ files. */
const sampleFiles: Record<string, Uint8Array | string> = {
  'wisch.json': '{}',
  'docs/spec.md': '# Spec',
  'docs/figures/diagram.png': new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
  '.wisch/history/2026-12-20.json': '{"event": "create"}',
  '.wisch/history/2026-12-21.json': '{"event": "edit"}',
  '.config/settings': 'value',
  'README.md': '# Readme',
}

/** Assert an import result is the success shape, or throw. */
function assertSuccess(result: WorkspaceZipImportResult): Extract<WorkspaceZipImportResult, { ok: true }> {
  if (!result.ok) throw new Error(result.error)
  return result
}


describe('exportWorkspaceZip / importWorkspaceZip round-trip', () => {
  it('round-trips a workspace with nested folders, binary files and .wisch/ files', async () => {
    const source = new MemoryWorkspace(sampleFiles)
    const zip = await exportWorkspaceZip(source.open())

    const target = new MemoryWorkspace()
    const result = assertSuccess(await importWorkspaceZip(target.open(), zip))

    expect(result.written).toContain('wisch.json')
    expect(result.written).toContain('docs/spec.md')
    expect(result.written).toContain('.wisch/history/2026-12-20.json')
    expect(result.written).toContain('.wisch/history/2026-12-21.json')
    expect(result.written).toContain('docs/figures/diagram.png')
    expect(result.written).toContain('README.md')

    const targetProvider = target.open()

    // Text files are byte-identical after round trip.
    const expectedText: Record<string, string> = {
      'wisch.json': '{}',
      'docs/spec.md': '# Spec',
      '.config/settings': 'value',
      'README.md': '# Readme',
    }
    for (const [path, expected] of Object.entries(expectedText)) {
      const readResult = await readText(targetProvider, path)
      if (!readResult.ok) throw new Error(`read ${path} failed`)
      expect(readResult.value.text).toBe(expected)
    }

    // Binary files are byte-identical.
    const sourceProvider = source.open()
    const sourceBin = await sourceProvider.read('docs/figures/diagram.png')
    const targetBin = await targetProvider.read('docs/figures/diagram.png')
    if (!sourceBin.ok) throw new Error('sourceBin read failed')
    if (!targetBin.ok) throw new Error('targetBin read failed')
    expect(targetBin.value.bytes).toEqual(sourceBin.value.bytes)
  })

  it('excludes node_modules/ and .git/ files and directories', async () => {
    const ws = new MemoryWorkspace({
      'node_modules/pkg/index.js': 'pkg',
      'node_modules/other/file.txt': 'other',
      '.git/config': 'config',
      '.git/HEAD': 'ref',
      'src/app.md': '# App',
    })

    const zip = await exportWorkspaceZip(ws.open())
    const target = new MemoryWorkspace()
    const result = assertSuccess(await importWorkspaceZip(target.open(), zip))

    expect(result.written).toContain('src/app.md')

    const listResult = await target.open().list()
    if (!listResult.ok) throw new Error('list failed')
    const filePaths = listResult.value
      .filter((e) => e.kind === 'file')
      .map((e) => e.path)
    expect(filePaths).toContain('src/app.md')
    expect(filePaths.find((p) => p.startsWith('node_modules/'))).toBeUndefined()
    expect(filePaths.find((p) => p.startsWith('.git/'))).toBeUndefined()
  })

  it('reports conflicts by default and skips existing files', async () => {
    const source = new MemoryWorkspace({
      'readme.md': '# Readme',
      'config.json': '{}',
    })

    const zip = await exportWorkspaceZip(source.open())

    const target = new MemoryWorkspace()
    target.outside.write('readme.md', new TextEncoder().encode('# Target version'))

    const result = assertSuccess(await importWorkspaceZip(target.open(), zip))

    expect(result.conflicts.map((c) => c.path)).toContain('readme.md')
    expect(result.written).toContain('config.json')

    const readResult = await readText(target.open(), 'readme.md')
    if (!readResult.ok) throw new Error('read readme failed')
    expect(readResult.value.text).toBe('# Target version')
  })

  it('honors onExisting "overwrite"', async () => {
    const source = new MemoryWorkspace({
      'readme.md': '# Readme',
    })

    const zip = await exportWorkspaceZip(source.open())

    const target = new MemoryWorkspace()
    target.outside.write('readme.md', new TextEncoder().encode('# Target version'))

    const result = assertSuccess(
      await importWorkspaceZip(target.open(), zip, { onExisting: 'overwrite' }),
    )

    expect(result.conflicts).toHaveLength(0)

    const readResult = await readText(target.open(), 'readme.md')
    if (!readResult.ok) throw new Error('read readme failed')
    expect(readResult.value.text).toBe('# Readme')
  })

  it('honors onExisting "keep-both"', async () => {
    const source = new MemoryWorkspace({
      'readme.md': '# Readme',
    })

    const zip = await exportWorkspaceZip(source.open())

    const target = new MemoryWorkspace()
    target.outside.write('readme.md', new TextEncoder().encode('# Target version'))

    const result = assertSuccess(
      await importWorkspaceZip(target.open(), zip, { onExisting: 'keep-both' }),
    )

    expect(result.conflicts).toHaveLength(0)

    const readExisting = await readText(target.open(), 'readme.md')
    if (!readExisting.ok) throw new Error('read readme failed')
    expect(readExisting.value.text).toBe('# Target version')

    const readNew = await readText(target.open(), 'readme (imported).md')
    if (!readNew.ok) throw new Error('read imported failed')
    expect(readNew.value.text).toBe('# Readme')
  })

  it('rejects unsafe zip paths and never writes them', async () => {
    const zip = makeZip({
      'safe.md': '# safe',
      '../evil.md': 'evil',
      '/abs.md': 'abs',
      'dir\\file.txt': 'backslash',
    })

    const target = new MemoryWorkspace()
    const result = assertSuccess(await importWorkspaceZip(target.open(), zip))

    expect(result.written).toContain('safe.md')

    const rejectedPaths = result.rejected.map((r) => r.path)
    expect(rejectedPaths).toContain('../evil.md')
    expect(rejectedPaths).toContain('/abs.md')
    expect(rejectedPaths).toContain('dir\\file.txt')

    const listResult = await target.open().list()
    if (!listResult.ok) throw new Error('list failed')
    const filePaths = listResult.value
      .filter((e) => e.kind === 'file')
      .map((e) => e.path)
    expect(filePaths).toContain('safe.md')
    expect(filePaths.find((p) => p.includes('evil') || p.includes('abs') || p.includes('\\\\'))).toBeUndefined()
  })

  it('returns an error result for malformed zip bytes', async () => {
    const target = new MemoryWorkspace()
    const badBytes = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7])
    const result = await importWorkspaceZip(target.open(), badBytes)

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).toBeDefined()
    }
  })

  it('never overwrites an earlier keep-both import', async () => {
    const target = new MemoryWorkspace({ 'a.md': 'original' })
    const provider = target.open()
    await importWorkspaceZip(provider, makeZip({ 'a.md': 'first' }), { onExisting: 'keep-both' })
    const second = await importWorkspaceZip(provider, makeZip({ 'a.md': 'second' }), { onExisting: 'keep-both' })
    expect(second.ok && second.written).toEqual(['a (imported 2).md'])
    const texts = await Promise.all(['a.md', 'a (imported).md', 'a (imported 2).md'].map(p => readText(provider, p)))
    expect(texts.map(r => (r.ok ? r.value.text : null))).toEqual(['original', 'first', 'second'])
  })

  it('refuses git metadata and node_modules at any depth on import', async () => {
    const target = new MemoryWorkspace({})
    const zip = makeZip({ '.git/hooks/post-checkout': '#!/bin/sh', 'sub/.git/config': 'x', 'a/node_modules/x.js': 'x', 'ok.md': 'fine' })
    const result = await importWorkspaceZip(target.open(), zip)
    expect(result.ok && result.written).toEqual(['ok.md'])
    expect(result.ok && result.rejected.map(r => r.path).sort()).toEqual(['.git/hooks/post-checkout', 'a/node_modules/x.js', 'sub/.git/config'])
  })
})

