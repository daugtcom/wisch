/**
 * The Rust core on the main thread: wisch-core without Typst. Loading is
 * asynchronous, calls after it are synchronous. Typesetting stays in the
 * engine's worker (src/render/engine).
 */
import * as glue from 'virtual:wisch-light-engine-glue'
import url from 'virtual:wisch-light-engine-wasm'
import { wasmModule } from './module'

export interface Core {
  workspaceIdentity(parts: Uint8Array[]): string
}

const module = wasmModule(glue, url)

const core: Core = {
  workspaceIdentity: parts => module.guard(() => glue.workspaceIdentity(parts)),
}

export async function loadCore(): Promise<Core> {
  await module.load()
  return core
}
