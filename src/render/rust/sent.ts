import type { RenderTypst } from '../../core/pipeline'
import type { FinishedOutput, PreviewRequest } from './preview'

/** The PDF on screen, with what it was made from. */
export interface ShownPdf {
  path: string
  source: string
  canExport: boolean
  pdf: Uint8Array
  /** Whether it was made from the workspace as it is now. */
  current: boolean
}

/**
 * The export renderer for "Mark as sent" with the Rust engine: the bytes of the
 * preview when it shows this exact text, otherwise a new run of the same
 * engine. It never returns a PDF the engine rejects.
 */
export function rustSentRender(
  render: (request: PreviewRequest, options: { keep: boolean }) => Promise<FinishedOutput>,
  shown: ShownPdf | undefined,
  request: PreviewRequest,
): RenderTypst {
  return async () => {
    if (shown?.current && shown.canExport && shown.path === request.path && shown.source === request.source) return shown.pdf
    const { pdf, report } = await render(request, { keep: true })
    if (!report.canExport) {
      const reasons = report.blocking.map(problem => problem.message).join(' ')
      throw new Error(`The PDF cannot be saved while problems block export. ${reasons}`)
    }
    if (!pdf) throw new Error(report.error ?? 'The PDF could not be rendered.')
    return pdf
  }
}
