import * as contract from 'virtual:wisch-storage-contract-glue'
import contractUrl from 'virtual:wisch-storage-contract-wasm'
import { describe, expect, it } from 'vitest'
import { loadCore } from '.'
import { wasmModule } from './module'

/** The native test vector of `workspace_identity`: a path, a file ID and a creation time. */
function vector() {
  const file = Uint8Array.of(2, 0, 0, 0, 0, 0, 0, 0)
  const created = new Uint8Array(16)
  new DataView(created.buffer).setUint32(0, 3_000_000_000, true)
  return [new TextEncoder().encode('docs'), file, created]
}
const IDENTITY = '9a3b212dd0d8ecc4ff6ada94ad8624c8'

describe('the core on the main thread', () => {
  it('answers a synchronous call with the result of the native core', async () => {
    const core = await loadCore()
    // No await: the call returns the value itself.
    expect(core.workspaceIdentity(vector().map(part => Array.from(part)))).toBe(IDENTITY)
    expect(await loadCore()).toBe(core)
  })

  it('replaces the instance after a panic', async () => {
    const module = wasmModule(contract, contractUrl)
    await module.load()
    for (let round = 0; round < 3; round++) {
      expect(() => module.guard(() => contract.trap())).toThrow(WebAssembly.RuntimeError)
      expect(module.guard(() => contract.workspaceIdentity(vector()))).toBe(IDENTITY)
    }
  })

  it('reports a failed download and tries again', async () => {
    let fail = true
    const module = wasmModule({
      default: async () => {
        if (fail) throw new TypeError('offline')
      },
      __wbg_reset_state: () => {},
    }, 'core.wasm')
    await expect(module.load()).rejects.toThrow('The Wisch core could not be loaded: offline')
    fail = false
    await expect(module.load()).resolves.toBeUndefined()
  })
})
