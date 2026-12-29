import type { StorageProvider } from '../storage'
import type { WorkspaceIndex } from '../core-wasm/workspace'
import { createEngine } from 'virtual:wisch-engine-provider'
import { createEngineWorkspace, type Engine } from '../render/engine/workspace'
import { createPreview } from '../render/preview'

let engine: Engine | undefined
let preview: ReturnType<typeof createPreview> | undefined

let ready = false
const listeners = new Set<() => void>()
export const engineReady = {
  read: () => ready,
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
}

function reportReady(next: boolean) {
  if (ready === next) return
  ready = next
  for (const listener of listeners) listener()
}

/** One PDF.js worker for the whole tab, started on first use. */
export function pdfPreview() {
  preview ??= createPreview()
  return preview
}

/** Checks and typesets a workspace with the tab's one engine worker, started on first use. */
export function engineWorkspace(provider: Pick<StorageProvider, 'read'>, listPaths: () => string[] | Promise<string[]>) {
  engine ??= createEngine(reportReady)
  return createEngineWorkspace(engine, provider, listPaths)
}

/** The index's files, for reruns that follow its watch events. */
export const indexPaths = (index: WorkspaceIndex) => () => index.files.map(file => file.path)

/** Every file as listed now, for tools that must see a file written a moment ago. */
export const livePaths = (provider: StorageProvider) => async () => {
  const result = await provider.list()
  if (!result.ok) throw new Error(`The workspace could not be read (${result.error.code}).`)
  return result.value.filter(entry => entry.kind === 'file').map(entry => entry.path)
}
