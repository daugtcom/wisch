import { useEffect, useRef, useState } from 'react'
import type { DocumentAnalysis } from '../core/agent-commands'
import { renderAnalysis } from '../core/pipeline'
import { loadBuiltinThemeFonts } from '../render/builtin-fonts'
import { renderingWorkers } from './render'

export type PreviewState =
  | { status: 'starting' }
  | { status: 'rendering'; pdf?: Uint8Array }
  /** `analysis` is the input this PDF was rendered from. */
  | { status: 'ready'; pdf: Uint8Array; pages: number; analysis: DocumentAnalysis }
  | { status: 'failed'; message: string; pdf?: Uint8Array }

const PAUSE_MS = 150

/**
 * Renders an analysed document through the render pipeline into `container`
 * after a short pause. Blank placeholders render as markers and problems never
 * stop the preview. The first render also downloads the Typst compiler, so it
 * gets its own state.
 */
export function usePreview(analysis: DocumentAnalysis | undefined) {
  const container = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<PreviewState>({ status: 'starting' })
  const first = useRef(true)
  const last = useRef<Uint8Array>(undefined)

  useEffect(() => {
    if (analysis === undefined) return
    let cancelled = false
    const timer = setTimeout(async () => {
      if (!first.current) setState({ status: 'rendering', pdf: last.current })
      const { renderer, preview } = renderingWorkers()
      try {
        const start = performance.now()
        const result = await renderAnalysis(analysis, {
          render: async project => {
            const compiling = performance.now()
            const pdf = await renderer.render(project)
            performance.measure('wisch:compile', { start: compiling })
            return pdf
          },
          loadBuiltinFonts: loadBuiltinThemeFonts,
          mode: 'preview',
        })
        if (cancelled) return
        if (!result.ok) throw new Error(result.code === 'render-failed' ? result.message : 'The PDF could not be rendered.')
        // PDF.js takes ownership of the buffer it paints from.
        const pages = await preview.paint(result.pdf.slice())
        if (cancelled) return
        container.current?.replaceChildren(...pages)
        performance.measure('wisch:render', { start })
        first.current = false
        last.current = result.pdf
        setState({ status: 'ready', pdf: result.pdf, pages: pages.length, analysis })
      } catch (error) {
        if (cancelled) return
        first.current = false
        setState({ status: 'failed', message: typstMessage(error), pdf: last.current })
      }
    }, first.current ? 0 : PAUSE_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [analysis])

  return { container, state }
}

/** Typst reports `/main.typ:3:5: error: …`; the generated source's position means nothing to the user. */
function typstMessage(error: unknown) {
  const text = error instanceof Error ? error.message : String(error)
  const line = text.split('\n').find(part => part.includes('error:')) ?? text.split('\n')[0]
  return line.replace(/^.*?error:\s*/, '') || 'The PDF could not be rendered.'
}
