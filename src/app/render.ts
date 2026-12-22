import { createRenderer } from '../render'
import { createPreview } from '../render/preview'

let renderer: ReturnType<typeof createRenderer> | undefined
let preview: ReturnType<typeof createPreview> | undefined

let progress: number | undefined
const listeners = new Set<() => void>()
export const compilerProgress = {
  read: () => progress,
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
}

/** One Typst worker and one PDF.js worker for the whole tab, started on first use. */
export function renderingWorkers() {
  renderer ??= createRenderer(percent => {
    progress = percent
    for (const listener of listeners) listener()
  })
  preview ??= createPreview()
  return { renderer, preview }
}
