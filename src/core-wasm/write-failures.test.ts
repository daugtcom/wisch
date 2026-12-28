import { describe, expect, it } from 'vitest'
import { MemoryWorkspace } from '../storage/memory'
import { readText, type StorageProvider, type StorageResult } from '../storage/provider'
import {
  HISTORY_INDEX_PATH,
  HISTORY_ROOT,
  listEntries,
  pruneEntries,
  readEntry,
  recordEntry,
  renameDocumentHistory,
  restoreEntry,
} from './history'
import { createFromTemplate, saveAsTemplate } from './templates'

const DOC = 'docs/response.md'
const encoder = new TextEncoder()

async function writeFile(provider: StorageProvider, path: string, text: string) {
  const result = await provider.write(path, encoder.encode(text))
  if (!result.ok) throw new Error(`write ${path} failed: ${result.error.code}`)
  return result.value
}

async function current(provider: StorageProvider, path: string): Promise<string> {
  const result = await readText(provider, path)
  if (!result.ok) throw new Error(`read ${path} failed: ${result.error.code}`)
  return result.value.text
}

async function entries(workspace: MemoryWorkspace, path = DOC) {
  const result = await listEntries(workspace.open(), path)
  if (!result.ok) throw new Error(`listEntries failed: ${result.error.code}`)
  return result.value
}

function serviceUnavailable(): StorageResult<never> {
  return { ok: false, error: { code: 'permission-lost' } }
}

describe('recordEntry failures partway through a write', () => {
  it('returns conflict when the manifest changes after it was read', async () => {
    const workspace = new MemoryWorkspace()
    const base = workspace.open()
    const first = await recordEntry(base, DOC, '# First\n', { kind: 'created', now: new Date('2026-12-01T09:00:00.000Z') })
    expect(first.ok).toBe(true)
    const folder = (JSON.parse(await current(base, HISTORY_INDEX_PATH)) as Record<string, string>)[DOC]
    const manifestPath = `${HISTORY_ROOT}/${folder}/entries.json`

    let raced = false
    const racing: StorageProvider = {
      ...base,
      async read(path) {
        const result = await base.read(path)
        if (!raced && path === manifestPath) {
          raced = true
          const bytes = result.ok ? result.value.bytes : new Uint8Array()
          await workspace.outside.write(path, bytes)
        }
        return result
      },
    }

    const second = await recordEntry(racing, DOC, '# Second\n', { kind: 'idle', now: new Date('2026-12-01T09:05:00.000Z') })
    expect(raced).toBe(true)
    expect(second).toMatchObject({ ok: false, error: { code: 'conflict', path: manifestPath } })
    // Only the first entry is listed; the second manifest write never replaced it.
    expect((await entries(workspace)).map(entry => entry.kind)).toEqual(['created'])
    const listed = await listEntries(base, DOC)
    expect(listed.ok && listed.value).toHaveLength(1)
  })

  it('stops and reports permission-lost when the manifest write is denied', async () => {
    const workspace = new MemoryWorkspace()
    const base = workspace.open()
    let writes = 0
    const denying: StorageProvider = {
      ...base,
      async write(path, bytes, expected) {
        writes += 1
        if (writes === 2) return serviceUnavailable()
        return base.write(path, bytes, expected)
      },
    }

    const result = await recordEntry(denying, DOC, '# Draft\n', { kind: 'created', now: new Date('2026-12-01T09:00:00.000Z') })
    expect(result).toEqual({ ok: false, error: { code: 'permission-lost' } })
    // The entry file was written first, but without its manifest and index it is not listed.
    expect(await entries(workspace)).toEqual([])
    const files = await base.list()
    const orphan = files.ok && files.value.some(entry => entry.kind === 'file' && entry.path.startsWith(`${HISTORY_ROOT}/`) && entry.path.endsWith('.md'))
    expect(orphan).toBe(true)
  })

  it('reports permission-lost from the very first read without writing anything', async () => {
    const workspace = new MemoryWorkspace()
    const base = workspace.open()
    workspace.revokeAccess()
    const result = await recordEntry(base, DOC, '# Draft\n', { kind: 'created' })
    expect(result).toEqual({ ok: false, error: { code: 'permission-lost' } })
    const files = await workspace.open().list()
    workspace.revokeAccess()
    expect(files).toEqual({ ok: false, error: { code: 'permission-lost' } })
  })

  it('never overwrites a different source at the same document path', async () => {
    const workspace = new MemoryWorkspace()
    const base = workspace.open()
    await recordEntry(base, DOC, '# One\n', { kind: 'created', now: new Date('2026-12-01T09:00:00.000Z') })
    const folder = (JSON.parse(await current(base, HISTORY_INDEX_PATH)) as Record<string, string>)[DOC]
    const source = `.wisch/history/${folder}/2026-12-01T09-05-00.000Z-idle.md`
    await writeFile(base, source, '# Someone else\n')

    const result = await recordEntry(base, DOC, '# Two\n', { kind: 'idle', now: new Date('2026-12-01T09:05:00.000Z') })
    expect(result).toMatchObject({ ok: false, error: { code: 'conflict', path: source } })
    expect(await current(base, source)).toBe('# Someone else\n')
    expect((await entries(workspace)).map(entry => entry.kind)).toEqual(['created'])
  })
})

describe('restore conflict and permission loss during a write', () => {
  const ORIGINAL = '---\ntitle: Original\n---\n\nFirst draft.\n'
  const TYPED = '---\ntitle: Edited\n---\n\nTyped but never recorded.\n'
  const OUTSIDE = '---\ntitle: External\n---\n\nChanged in another editor.\n'

  async function setup() {
    const workspace = new MemoryWorkspace()
    const provider = workspace.open()
    await writeFile(provider, DOC, ORIGINAL)
    const recorded = await recordEntry(provider, DOC, ORIGINAL, {
      kind: 'created',
      now: new Date('2026-12-01T09:00:00.000Z'),
    })
    if (!recorded.ok || !recorded.value) throw new Error('record failed')
    await writeFile(provider, DOC, TYPED)
    return { workspace, provider, entry: recorded.value }
  }

  it('reports stale and keeps the external edit when the document changes before its write', async () => {
    const { workspace, provider, entry } = await setup()
    let raced = false
    let newTag = ''
    const racing: StorageProvider = {
      ...provider,
      async read(path) {
        const result = await provider.read(path)
        if (!raced && path === DOC) {
          raced = true
          await workspace.outside.write(DOC, encoder.encode(OUTSIDE))
          const after = await provider.read(DOC)
          if (after.ok) newTag = after.value.versionTag
        }
        return result
      },
    }

    const result = await restoreEntry(racing, DOC, entry.id, {})
    expect(raced).toBe(true)
    expect(result).toEqual({
      ok: false,
      error: { code: 'stale', path: DOC, currentVersionTag: newTag },
    })
    // The external edit is untouched; the typed text was recorded before stopping.
    expect(await current(provider, DOC)).toBe(OUTSIDE)
    const listed = await entries(workspace)
    expect(listed.map(item => item.kind)).toEqual(['idle', 'created'])
    const idle = await readEntry(provider, DOC, listed[0].id)
    expect(idle).toEqual({ ok: true, value: TYPED })
  })

  it('reports permission-lost when the document write is denied after the idle entry', async () => {
    const { workspace, provider, entry } = await setup()
    const denying: StorageProvider = {
      ...provider,
      async write(path, bytes, expected) {
        if (path === DOC) return serviceUnavailable()
        return provider.write(path, bytes, expected)
      },
    }

    const result = await restoreEntry(denying, DOC, entry.id, {})
    expect(result).toEqual({ ok: false, error: { code: 'permission-lost' } })
    expect(await current(provider, DOC)).toBe(TYPED)
    const listed = await entries(workspace)
    expect(listed.map(item => item.kind)).toEqual(['idle', 'created'])
  })

  it('returns conflict when a history write is denied by a raced manifest', async () => {
    const { workspace, provider, entry } = await setup()
    const folder = (JSON.parse(await current(provider, HISTORY_INDEX_PATH)) as Record<string, string>)[DOC]
    const manifestPath = `${HISTORY_ROOT}/${folder}/entries.json`
    let raced = false
    const racing: StorageProvider = {
      ...provider,
      async read(path) {
        const result = await provider.read(path)
        if (!raced && path === manifestPath) {
          raced = true
          if (result.ok) await workspace.outside.write(path, result.value.bytes)
        }
        return result
      },
    }

    const result = await restoreEntry(racing, DOC, entry.id, {})
    expect(raced).toBe(true)
    expect(result).toMatchObject({ ok: false, error: { code: 'conflict', path: manifestPath } })
    expect(await current(provider, DOC)).toBe(TYPED)
  })
})

describe('renameDocumentHistory failures', () => {
  it('returns conflict when the index changed after it was read', async () => {
    const workspace = new MemoryWorkspace()
    const base = workspace.open()
    await recordEntry(base, DOC, '# One\n', { kind: 'created' })
    let raced = false
    const racing: StorageProvider = {
      ...base,
      async read(path) {
        const result = await base.read(path)
        if (!raced && path === HISTORY_INDEX_PATH) {
          raced = true
          if (result.ok) await workspace.outside.write(path, result.value.bytes)
        }
        return result
      },
    }

    const result = await renameDocumentHistory(racing, DOC, 'docs/renamed.md')
    expect(raced).toBe(true)
    expect(result).toMatchObject({ ok: false, error: { code: 'conflict', path: HISTORY_INDEX_PATH } })
    expect((await entries(workspace, DOC)).length).toBe(1)
    expect(await entries(workspace, 'docs/renamed.md')).toEqual([])
  })

  it('returns permission-lost when the index write is denied and keeps the old mapping', async () => {
    const workspace = new MemoryWorkspace()
    const base = workspace.open()
    await recordEntry(base, DOC, '# One\n', { kind: 'created' })
    const denying: StorageProvider = {
      ...base,
      async write(path, bytes, expected) {
        if (path === HISTORY_INDEX_PATH) return serviceUnavailable()
        return base.write(path, bytes, expected)
      },
    }

    const result = await renameDocumentHistory(denying, DOC, 'docs/renamed.md')
    expect(result).toEqual({ ok: false, error: { code: 'permission-lost' } })
    expect((await entries(workspace, DOC)).length).toBe(1)
    expect(await entries(workspace, 'docs/renamed.md')).toEqual([])
  })
})

describe('pruneEntries failures partway through', () => {
  const NOW = new Date('2026-12-21T12:00:00.000Z')

  async function setup() {
    const workspace = new MemoryWorkspace()
    const provider = workspace.open()
    const old = await recordEntry(provider, DOC, 'old\n', {
      kind: 'agent-edit',
      now: new Date('2024-01-01T10:00:00.000Z'),
    })
    const newer = await recordEntry(provider, DOC, 'newer\n', {
      kind: 'agent-edit',
      now: new Date('2024-01-01T11:00:00.000Z'),
    })
    const kept = await recordEntry(provider, DOC, 'named\n', {
      kind: 'named',
      name: 'Kept',
      now: new Date('2024-01-02T10:00:00.000Z'),
    })
    if (!old.ok || !old.value || !newer.ok || !newer.value || !kept.ok || !kept.value) {
      throw new Error('record failed')
    }
    return { workspace, provider, old: old.value, newer: newer.value, kept: kept.value }
  }

  it('reports permission-lost when deleting an old entry file is denied', async () => {
    const { workspace, provider, old, newer, kept } = await setup()
    const folder = (JSON.parse(await current(provider, HISTORY_INDEX_PATH)) as Record<string, string>)[DOC]
    const oldPath = `${HISTORY_ROOT}/${folder}/${old.file}`
    const denying: StorageProvider = {
      ...provider,
      async delete(path, expected) {
        if (path === oldPath) return serviceUnavailable()
        return provider.delete(path, expected)
      },
    }

    const result = await pruneEntries(denying, DOC, NOW)
    expect(result).toEqual({ ok: false, error: { code: 'permission-lost' } })
    // The manifest was written first, so the removed entry is no longer listed.
    expect((await entries(workspace)).map(entry => entry.id)).toEqual([kept.id, newer.id])
    const files = await provider.list()
    expect(files.ok && files.value.some(entry => entry.kind === 'file' && entry.path === oldPath)).toBe(true)
  })

  it('returns conflict when the manifest changes after it was read', async () => {
    const { workspace, provider, old, newer, kept } = await setup()
    const folder = (JSON.parse(await current(provider, HISTORY_INDEX_PATH)) as Record<string, string>)[DOC]
    const manifestPath = `${HISTORY_ROOT}/${folder}/entries.json`
    let raced = false
    const racing: StorageProvider = {
      ...provider,
      async read(path) {
        const result = await provider.read(path)
        if (!raced && path === manifestPath) {
          raced = true
          if (result.ok) await workspace.outside.write(path, result.value.bytes)
        }
        return result
      },
    }

    const result = await pruneEntries(racing, DOC, NOW)
    expect(raced).toBe(true)
    expect(result).toMatchObject({ ok: false, error: { code: 'conflict', path: manifestPath } })
    expect((await entries(workspace)).map(entry => entry.id)).toEqual([kept.id, newer.id, old.id])
    const listed = await provider.list()
    // Nothing was deleted: the manifest write failed before the deletes.
    expect(listed.ok && listed.value.filter(entry => entry.kind === 'file' && entry.path.endsWith('.md')).length).toBe(3)
  })
})

describe('template writes conflict and permission loss', () => {
  const NDA = '---\ntitle: NDA\n---\nBody\n'

  it('maps a raced target write to target-exists without overwriting it', async () => {
    const workspace = new MemoryWorkspace({ 'templates/nda.md': NDA })
    const base = workspace.open()
    let raced = false
    const racing: StorageProvider = {
      ...base,
      async write(path, bytes, expected) {
        if (!raced && path === 'docs/test.md') {
          raced = true
          await workspace.outside.write(path, encoder.encode('someone else'))
        }
        return base.write(path, bytes, expected)
      },
    }

    const result = await createFromTemplate(racing, 'nda', 'docs/test.md')
    expect(raced).toBe(true)
    expect(result).toEqual({ ok: false, error: { code: 'target-exists', path: 'docs/test.md' } })
    expect(await current(base, 'docs/test.md')).toBe('someone else')
  })

  it('returns permission-lost when creating the document is denied', async () => {
    const workspace = new MemoryWorkspace({ 'templates/nda.md': NDA })
    const base = workspace.open()
    const denying: StorageProvider = {
      ...base,
      async write(path, bytes, expected) {
        if (path === 'docs/test.md') return serviceUnavailable()
        return base.write(path, bytes, expected)
      },
    }

    const result = await createFromTemplate(denying, 'nda', 'docs/test.md')
    expect(result).toEqual({ ok: false, error: { code: 'permission-lost' } })
    expect((await base.read('docs/test.md')).ok).toBe(false)
  })

  it('maps a raced save-as-template write to target-exists', async () => {
    const workspace = new MemoryWorkspace({ [DOC]: '---\ntemplate: old\ntitle: X\n---\nBody\n' })
    const base = workspace.open()
    let raced = false
    const racing: StorageProvider = {
      ...base,
      async write(path, bytes, expected) {
        if (!raced && path === 'templates/nda.md') {
          raced = true
          await workspace.outside.write(path, encoder.encode('existing template'))
        }
        return base.write(path, bytes, expected)
      },
    }

    const result = await saveAsTemplate(racing, DOC, 'nda')
    expect(raced).toBe(true)
    expect(result).toEqual({ ok: false, error: { code: 'target-exists', path: 'templates/nda.md' } })
    expect(await current(base, 'templates/nda.md')).toBe('existing template')
  })

  it('returns permission-lost when saving a template is denied', async () => {
    const workspace = new MemoryWorkspace({ [DOC]: '---\ntemplate: old\n---\nBody\n' })
    const base = workspace.open()
    const denying: StorageProvider = {
      ...base,
      async write(path, bytes, expected) {
        if (path === 'templates/nda.md') return serviceUnavailable()
        return base.write(path, bytes, expected)
      },
    }

    const result = await saveAsTemplate(denying, DOC, 'nda')
    expect(result).toEqual({ ok: false, error: { code: 'permission-lost' } })
    expect((await base.read('templates/nda.md')).ok).toBe(false)
  })
})
