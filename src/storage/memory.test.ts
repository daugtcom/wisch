import { describe, expect, it } from 'vitest'
import { describeStorageProvider } from './contract'
import { MemoryWorkspace } from './memory'
import { readText } from './provider'

describeStorageProvider('MemoryWorkspace', () => {
  const workspace = new MemoryWorkspace()
  return { provider: workspace.open(), outside: workspace.outside, revokeAccess: () => workspace.revokeAccess() }
})

describe('MemoryWorkspace', () => {
  it('seeds files and shares them between connections', async () => {
    const workspace = new MemoryWorkspace({ 'wisch.json': '{}', 'logo.png': Uint8Array.of(1, 2) })
    const [a, b] = [workspace.open(), workspace.open()]
    const written = await a.write('doc.md', new TextEncoder().encode('hi'))
    expect(await readText(b, 'doc.md')).toEqual({ ok: true, value: { text: 'hi', versionTag: written.ok && written.value } })
    expect(await readText(b, 'wisch.json')).toMatchObject({ ok: true, value: { text: '{}' } })
  })

  it('throws when seeding or writing outside with an invalid path', async () => {
    expect(() => new MemoryWorkspace({ '../x': '' })).toThrow('invalid-path ../x')
    await expect(new MemoryWorkspace().outside.remove('missing')).rejects.toThrow('not-found missing')
  })
})
