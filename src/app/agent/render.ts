import type { RenderCallback } from '../../core/agent-commands'
import { createRenderCallback } from '../../core/pipeline'
import { loadBuiltinThemeFonts } from '../../render/builtin-fonts'
import { renderingWorkers } from '../render'

export const PREVIEW_IMAGE_WIDTH = 700
export const PREVIEW_MAX_PAGES = 6

/**
 * The agent commands' renderer: the Typst worker compiles the PDF and PDF.js
 * paints up to six small JPEG page images for `render_preview`.
 */
export function createAgentRenderCallback(): RenderCallback {
  const renderPdf = createRenderCallback(
    project => renderingWorkers().renderer.render(project),
    loadBuiltinThemeFonts,
  )
  return async analysis => {
    const output = await renderPdf(analysis)
    const pages = await renderingWorkers().preview.pageImages(output.pdf.slice(), {
      width: PREVIEW_IMAGE_WIDTH,
      maxPages: PREVIEW_MAX_PAGES,
    })
    return { pdf: output.pdf, pageCount: output.pageCount, pages, warnings: output.warnings }
  }
}
