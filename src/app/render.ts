import { createRenderer } from '../render'
import { createPreview } from '../render/preview'

let renderer: ReturnType<typeof createRenderer> | undefined
let preview: ReturnType<typeof createPreview> | undefined

/** One Typst worker and one PDF.js worker for the whole tab, started on first use. */
export function renderingWorkers() {
  renderer ??= createRenderer()
  preview ??= createPreview()
  return { renderer, preview }
}
