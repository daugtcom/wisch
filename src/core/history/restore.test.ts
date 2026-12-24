import { describe, expect, it } from 'vitest'
import { MemoryWorkspace } from '../storage/memory'
import { readText } from '../storage/provider'
import { listEntries, recordEntry } from './index'
import { compareEntries } from './compare'
import { restoreEntry, restoreField, restoreTextChanges } from './restore'

const DOC = 'bids/2026-12-stadt-wien/response.md'

async function record(workspace: MemoryWorkspace, source: string): Promise<any> {
  await workspace.open().write(DOC, new TextEncoder().encode(source))
  const result = await recordEntry(workspace.open(), DOC, source, { kind: 'created', now: new Date() })
  if (!result.ok) throw new Error('recordEntry failed')
  return result.value
}

async function current(workspace: MemoryWorkspace): Promise<string> {
  const result = await readText(workspace.open(), DOC)
  if (!result.ok) throw new Error('readText failed')
  return result.value.text
}

describe('restoreEntry', () => {
  it('restores whole document and creates a new named entry', async () => {
    const workspace = new MemoryWorkspace()
    const source = '# Title\nHello world\nHello again'
    const entry = await record(workspace, source)
    await workspace.open().write(DOC, new TextEncoder().encode('# Title\nChanged'))
    const result = await restoreEntry(workspace.open(), DOC, entry.id, {})
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.source).toBe(source)
    expect(await current(workspace)).toBe(source)

    const list = await listEntries(workspace.open(), DOC)
    if (!list.ok) throw new Error('listEntries failed')
    const restored = list.value.find((e: any) => e.name && e.name.startsWith('Restored from'))
    expect(restored).toBeDefined()
    if (!restored) throw new Error('restored entry missing')
    expect(entry.id).not.toBe(restored.id) // old entry unchanged
  })

  it('restores whole document and rejects a stale version tag', async () => {
    const workspace = new MemoryWorkspace()
    const source = '# Title\nHello world\nHello again'
    const entry = await record(workspace, source)
    const result = await restoreEntry(workspace.open(), DOC, entry.id, { currentVersionTag: 'old-version' })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('stale')
  })

  it('returns not-found for unknown entry', async () => {
    const workspace = new MemoryWorkspace()
    const result = await restoreEntry(workspace.open(), 'non-existent-document.md', 'nope', {})
    expect(result.ok).toBe(false)
  })
})

describe('restoreField', () => {
  it('restores scalar field value and keeps comments and body bytes', async () => {
    const workspace = new MemoryWorkspace()
    const source = '---\n# a comment\ntitle: T\nterm_months: 12\n---\n# Title\n'
    const entry = await record(workspace, source)
    await workspace.open().write(DOC, new TextEncoder().encode('---\n# a comment\ntitle: T\nterm_months: 24\n---\n# Title\n'))
    const result = await restoreField(workspace.open(), DOC, entry.id, 'term_months', {})
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.source).toBe(source)
    expect(await current(workspace)).toBe(source)
    const list = await listEntries(workspace.open(), DOC)
    if (!list.ok) throw new Error('listEntries failed')
    expect(list.value[0]).toMatchObject({ kind: 'named' })
    expect(list.value[0].name).toMatch(/^Restored from /)
  })

  it('restores nested field value', async () => {
    const workspace = new MemoryWorkspace()
    const source = '---\nrecipient:\n  name: Stadt Wien\n---\nBody\n'
    const entry = await record(workspace, source)
    await workspace.open().write(DOC, new TextEncoder().encode('---\nrecipient:\n  name: Someone Else\n---\nBody\n'))
    const result = await restoreField(workspace.open(), DOC, entry.id, 'recipient.name', {})
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.source).toContain('name: Stadt Wien')
    expect(result.value.source).toContain('Body')
  })

  it('restores an array item field', async () => {
    const workspace = new MemoryWorkspace()
    const source = '---\nitems:\n  - description: Design\n    quantity: 1\n  - description: Build\n    quantity: 2\n---\nBody\n'
    const entry = await record(workspace, source)
    await workspace.open().write(DOC, new TextEncoder().encode('---\nitems:\n  - description: Design\n    quantity: 5\n  - description: Build\n    quantity: 2\n---\nBody\n'))
    const result = await restoreField(workspace.open(), DOC, entry.id, 'items.0.quantity', {})
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.source).toContain('quantity: 1')
    expect(result.value.source).toContain('quantity: 2')
    expect(result.value.source).toContain('Body')
  })

  it('removes field when absent in entry', async () => {
    const workspace = new MemoryWorkspace()
    const source = '---\ntitle: T\n---\n# Title\n'
    const entry = await record(workspace, source)
    await workspace.open().write(DOC, new TextEncoder().encode('---\ntitle: T\nfoo: 12\n---\n# Title\n'))
    const result = await restoreField(workspace.open(), DOC, entry.id, 'foo', {})
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.source).not.toContain('foo: 12')
    expect(result.value.source).toContain('title: T')
  })
})

describe('restoreTextChanges', () => {
  const SOURCE = '---\ntitle: T\n---\n# Title\n\nHello world\n'

  it('restores only the selected change and keeps unselected ones', async () => {
    const workspace = new MemoryWorkspace()
    const entry = await record(workspace, SOURCE)
    const changed = '---\ntitle: T\n---\n# Title\n\nHello there world\n'
    await workspace.open().write(DOC, new TextEncoder().encode(changed))

    const diff = await compareEntries(workspace.open(), DOC, entry.id, 'current', changed)
    const added = diff.text.findIndex(change => change.kind === 'added')
    expect(added).toBeGreaterThanOrEqual(0)

    // Restoring the added word removes it, back to the entry's sentence.
    const result = await restoreTextChanges(workspace.open(), DOC, entry.id, [added], {})
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.source).toBe(SOURCE)
    expect(await current(workspace)).toBe(SOURCE)
  })

  it('keeps changes that were not selected', async () => {
    const workspace = new MemoryWorkspace()
    const entry = await record(workspace, SOURCE)
    const changed = '---\ntitle: T\n---\n# Title\n\nHello there world\n'
    await workspace.open().write(DOC, new TextEncoder().encode(changed))
    const result = await restoreTextChanges(workspace.open(), DOC, entry.id, [], {})
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.source).toBe(changed)
  })

  it('brings back a removed word when selected', async () => {
    const workspace = new MemoryWorkspace()
    const entry = await record(workspace, '---\ntitle: T\n---\n\nHello big world\n')
    await workspace.open().write(DOC, new TextEncoder().encode('---\ntitle: T\n---\n\nHello world\n'))
    const diff = await compareEntries(workspace.open(), DOC, entry.id, 'current', '---\ntitle: T\n---\n\nHello world\n')
    const removed = diff.text.findIndex(change => change.kind === 'removed')
    expect(removed).toBeGreaterThanOrEqual(0)
    const result = await restoreTextChanges(workspace.open(), DOC, entry.id, [removed], {})
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.source).toBe('---\ntitle: T\n---\n\nHello big world\n')
  })

  it('rejects a stale version tag', async () => {
    const workspace = new MemoryWorkspace()
    const entry = await record(workspace, SOURCE)
    const result = await restoreTextChanges(workspace.open(), DOC, entry.id, [], { currentVersionTag: 'old-version' })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('stale')
  })
})

describe('restoring without frontmatter', () => {
  it('replaces the body of a document without frontmatter', async () => {
    const workspace = new MemoryWorkspace()
    const entry = await record(workspace, 'Hello big world\n')
    await workspace.open().write(DOC, new TextEncoder().encode('Hello world\n'))
    const diff = await compareEntries(workspace.open(), DOC, entry.id, 'current', 'Hello world\n')
    const removed = diff.text.findIndex(change => change.kind === 'removed')
    const result = await restoreTextChanges(workspace.open(), DOC, entry.id, [removed], {})
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.source).toBe('Hello big world\n')
    expect(await current(workspace)).toBe('Hello big world\n')
  })

  it('replaces the body when the frontmatter is never closed', async () => {
    const workspace = new MemoryWorkspace()
    const entry = await record(workspace, '---\nHello big world\n')
    await workspace.open().write(DOC, new TextEncoder().encode('---\nHello world\n'))
    const result = await restoreTextChanges(workspace.open(), DOC, entry.id, [], {})
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.source).toBe('---\nHello world\n')
  })
})

async function tag(workspace: MemoryWorkspace): Promise<string> {
  const result = await workspace.open().read(DOC)
  if (!result.ok) throw new Error('read failed')
  return result.value.versionTag
}

describe('stale restore errors', () => {
  it('report the current version tag of the file', async () => {
    const workspace = new MemoryWorkspace()
    const entry = await record(workspace, '---\ntitle: T\n---\n\nHello world\n')
    const actual = await tag(workspace)
    const options = { currentVersionTag: 'old-version' }
    const results = [
      await restoreEntry(workspace.open(), DOC, entry.id, options),
      await restoreField(workspace.open(), DOC, entry.id, 'title', options),
      await restoreTextChanges(workspace.open(), DOC, entry.id, [], options),
    ]
    for (const result of results) {
      expect(result.ok).toBe(false)
      expect(result.error).toMatchObject({ code: 'stale', path: DOC, currentVersionTag: actual })
    }
  })
})
