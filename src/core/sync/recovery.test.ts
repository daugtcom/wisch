import { describe, expect, it, beforeEach } from 'vitest'
import { saveRecoveryDraft, listRecoveryDrafts, clearRecoveryDraft, recoverAfterReconnect } from './recovery'
import { MemoryRecoveryStore } from './recovery'
import { MemoryWorkspace } from '../storage/memory'

describe('RecoveryStore', () => {
  let workspace: MemoryWorkspace
  let provider: ReturnType<MemoryWorkspace['open']>
  let store: MemoryRecoveryStore

  beforeEach(async () => {
    workspace = new MemoryWorkspace({ 'x.md': 'mine' })
    provider = workspace.open()
    store = new MemoryRecoveryStore()
  })

  it('saves a recovery draft', async () => {
    await saveRecoveryDraft(store, 'x.md', 'my draft')
    const drafts = await listRecoveryDrafts(store)
    expect(drafts).toHaveLength(1)
    expect(drafts[0].path).toBe('x.md')
    expect(drafts[0].source).toBe('my draft')
  })

  it('lists drafts and clears them', async () => {
    await saveRecoveryDraft(store, 'x.md', 'my draft')
    const drafts = await listRecoveryDrafts(store)
    expect(drafts).toHaveLength(1)
    await clearRecoveryDraft(store, 'x.md')
    expect(await listRecoveryDrafts(store)).toHaveLength(0)
  })

  it('recovers entries needing conflict resolution', async () => {
    await saveRecoveryDraft(store, 'x.md', 'old content')
    await workspace.outside.write('x.md', new TextEncoder().encode('new content'))
    const entries = await recoverAfterReconnect(provider, store)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ path: 'x.md', draftSource: 'old content', currentSource: 'new content' })
    expect('currentVersionTag' in entries[0]).toBe(true)
  })

  it('recovers a missing file as downloadable', async () => {
    await saveRecoveryDraft(store, 'missing.md', 'missing content')
    const entries = await recoverAfterReconnect(provider, store)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ path: 'missing.md', draftSource: 'missing content', missing: true })
  })

  it('removes equal drafts after reconnect', async () => {
    await saveRecoveryDraft(store, 'x.md', 'mine')
    const entries = await recoverAfterReconnect(provider, store)
    expect(entries).toHaveLength(0)
  })
})
