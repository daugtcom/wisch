import type { StorageProvider } from '../core/storage'
import type { WorkspaceIndex } from '../core/workspace'
import { createEngine } from '../render/engine/client'
import { createEngineWorkspace, type Engine } from '../render/engine/workspace'
import { createPreview } from '../render/preview'

let engine: Engine | undefined
let preview: ReturnType<typeof createPreview> | undefined

let progress: number | undefined
const listeners = new Set<() => void>()
export const engineProgress = {
  read: () => progress,
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
}

function reportProgress(percent: number) {
  progress = percent
  for (const listener of listeners) listener()
}

/** One PDF.js worker for the whole tab, started on first use. */
export function pdfPreview() {
  preview ??= createPreview()
  return preview
}

/** Checks and typesets a workspace with the tab's one engine worker, started on first use. */
export function engineWorkspace(provider: Pick<StorageProvider, 'read'>, listPaths: () => string[] | Promise<string[]>) {
  engine ??= createEngine(reportProgress)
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
