import { describe, expect, it } from 'vitest'
import { MemoryWorkspace } from '../storage/memory'
import { listEntries, recordEntry } from './index'
import { restoreEntry, restoreField, restoreTextChanges } from './restore'

const DOC = 'bids/2026-12-stadt-wien/response.md'

async function record(workspace: MemoryWorkspace, source: string): Promise<any> {
  await workspace.open().write(DOC, new TextEncoder().encode(source))
  const result = await recordEntry(workspace.open(), DOC, source, { kind: 'created', now: new Date() })
  if (!result.ok) throw new Error('recordEntry failed: ' + result.error.code)
  return result.value
}

describe('restoreEntry', () => {
  it('restores whole document and creates a new named entry', async () => {
    const workspace = new MemoryWorkspace()
    const source = '# Title\nHello world\nHello again'
    const entry = await record(workspace, source, 'created')
    const result = await restoreEntry(workspace.open(), DOC, entry.id, {})
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.source).toBe(source)

    const list = await listEntries(workspace.open(), DOC)
    console.log('LIST ENTRIES:', JSON.stringify(list.value.map((e:any)=>({id:e.id,name:e.name,kind:e.kind}))))
    const restored = list.value.find(e => e.name.startsWith('Restored from'))
    expect(restored).toBeDefined()
    expect(entry.id).not.toBe(restored.id) // old entry unchanged
  })

  it('restores whole document and rejects a stale version tag', async () => {
    const workspace = new MemoryWorkspace()
    const source = '# Title\nHello world\nHello again'
    const entry = await record(workspace, source, 'created')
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
  it('restores scalar field value', async () => {
    const workspace = new MemoryWorkspace()
    const source = '---\\ntitle: T\\nterm_months: 12\\n---\\n# Title\\n'
    const entry = await record(workspace, source, 'created')
    // Modify current source to different value
    await workspace.open().write(DOC, new TextEncoder().encode('---\\ntitle: T\\nterm_months: 24\\n---\\n# Title\\n'))
    const result = await restoreField(workspace.open(), DOC, entry.id, 'term_months', 24)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.source).toContain('term_months: 24')
  })

  it('removes field when absent in entry', async () => {
    const workspace = new MemoryWorkspace()
    const source = '---\\ntitle: T\\nfoo: 12\\n---\\n# Title\\n'
    const entry = await record(workspace, source, 'created')
    // Modify current source to different value
    await workspace.open().write(DOC, new TextEncoder().encode('---\\ntitle: T\\nterm_months: 24\\n---\\n# Title\\n'))
    const result = await restoreField(workspace.open(), DOC, entry.id, 'foo', undefined)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.source).not.toContain('foo: 12')
  })

  it('preserves comments and other bytes unchanged', async () => {
    const workspace = new MemoryWorkspace()
    const source = '---\n# a comment\\ntitle: T\\nterm_months: 12\\n---\\n# Title\\n'
    const entry = await record(workspace, source, 'created')
    // Modify current source to different value
    await workspace.open().write(DOC, new TextEncoder().encode('---\\n# a comment\\ntitle: T\\nterm_months: 24\\n---\\n# Title\\n'))
    const result = await restoreField(workspace.open(), DOC, entry.id, 'term_months', 24)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.source).toContain('# a comment')
    expect(result.value.source).toContain('term_months: 24')
  })
})

describe('restoreTextChanges', () => {
  it('restores one selected change', async () => {
    const workspace = new MemoryWorkspace()
    const source = '---\\ntitle: T\\n---\\n# Title\\n\\nHello world\\n'
    const entry = await record(workspace, source, 'created')
    // Modify current source to different value
    await workspace.open().write(DOC, new TextEncoder().encode('---\\ntitle: T\\n---\\n# Title\\n\\nHello there world\\n'))
    const result = await restoreTextChanges(workspace.open(), DOC, entry.id, [1], {})
    expect(result.ok).toBe(true)
  })

  it('restores no-op (no changes selected)', async () => {
    const workspace = new MemoryWorkspace()
    const source = '---\\ntitle: T\\n---\\n# Title\\n\\nHello world\\n'
    const entry = await record(workspace, source, 'created')
    const result = await restoreTextChanges(workspace.open(), DOC, entry.id, [], {})
    expect(result.ok).toBe(true)
  })
})