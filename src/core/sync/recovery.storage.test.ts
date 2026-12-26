import { describe, expect, it } from 'vitest'
import { LocalStorageRecoveryStore } from './recovery'

/** A minimal Storage-like object backed by a Map. */
function createFakeStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => { map.set(key, value) },
    removeItem: (key: string) => { map.delete(key) },
    key: (index: number) => [...map.keys()][index] ?? null,
    get length() { return map.size },
  }
}

describe('LocalStorageRecoveryStore', () => {
  it('saves and lists drafts using an injected fake storage', async () => {
    const storage = createFakeStorage()
    const store = new LocalStorageRecoveryStore('workspace:recovery:', storage)
    await store.save('x.md', 'my draft', '2026-01-01T00:00:00.000Z')
    const drafts = await store.list()
    expect(drafts).toHaveLength(1)
    expect(drafts[0]).toMatchObject({ path: 'x.md', source: 'my draft', savedAt: '2026-01-01T00:00:00.000Z' })
    await store.remove('x.md')
    expect(await store.list()).toHaveLength(0)
  })

  it('uses globalThis.localStorage when no storage is injected', async () => {
    // Node has no localStorage; the store should then behave as empty.
    const store = new LocalStorageRecoveryStore('workspace:recovery:')
    const drafts = await store.list()
    expect(drafts).toEqual([])
  })

  it('keeps the drafts of different prefixes apart', async () => {
    const storage = createFakeStorage()
    const first = new LocalStorageRecoveryStore('a:', storage)
    const second = new LocalStorageRecoveryStore('b:', storage)
    await first.save('x.md', 'of a', '2026-01-01T00:00:00.000Z')
    expect(await second.list()).toEqual([])
    await second.save('x.md', 'of b', '2026-01-01T00:00:00.000Z')
    await second.remove('x.md')
    expect((await first.list()).map(draft => draft.source)).toEqual(['of a'])
  })
})
