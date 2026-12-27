import { __wbg_reset_state as reset } from 'virtual:wisch-light-engine-glue'
import { describe, expect, it } from 'vitest'
import { MemoryWorkspace } from '../core/storage/memory'
import { createWorkspaceIndex } from './workspace'

describe('workspace index after the module was replaced', () => {
  it('rebuilds its state and keeps updating', async () => {
    const workspace = new MemoryWorkspace({ 'profiles/a.json': '{}', 'wisch.json': '{"theme":"t"}' })
    const index = await createWorkspaceIndex(workspace.open())
    // What the loader does after a trap in any call.
    reset()
    expect(index.resolve('profile', 'a')).toMatchObject({ path: 'profiles/a.json' })
    reset()
    await workspace.outside.write('profiles/b.json', new TextEncoder().encode('{}'))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(index.files.map(file => file.path)).toEqual(['profiles/a.json', 'profiles/b.json', 'wisch.json'])
    expect(index.settings).toEqual({ theme: 't' })
    index.dispose()
  })
})
