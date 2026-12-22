import { useEffect, useRef, useState } from 'react'
import type { DocumentAnalysis } from '../core/agent-commands'
import { renderAnalysis } from '../core/pipeline'
import type { OpenedPreview, PageSize } from '../render/preview'
import { loadBuiltinThemeFonts } from '../render/builtin-fonts'
import { renderingWorkers } from './render'
import { usePagePainter } from './usePagePainter'

/** A PDF open for lazy page drawing and text lookup. */
export interface PreviewDoc {
  /** Distinguishes renders so React mounts fresh page placeholders. */
  id: number
  preview: OpenedPreview
  sizes: PageSize[]
  pageCount: number
}

export type PreviewState =
  | { status: 'starting' }
  | { status: 'rendering'; doc?: PreviewDoc }
  /** `analysis` is the input this PDF was rendered from. */
  | { status: 'ready'; pdf: Uint8Array; pages: number; analysis: DocumentAnalysis; doc: PreviewDoc }
  | { status: 'failed'; message: string; doc?: PreviewDoc }

const PAUSE_MS = 150
let nextDocId = 0

/**
 * Renders an analysed document through the render pipeline after a short
 * pause. Blank placeholders render as markers and problems never stop the
 * preview. The first render also downloads the Typst compiler, so it gets its
 * own state. Page canvases are painted only while their placeholder is in the
 * preview viewport; the PDF stays open for text lookups instead.
 */
export function usePreview(analysis: DocumentAnalysis | undefined) {
  const container = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<PreviewState>({ status: 'starting' })
  const first = useRef(true)
  const last = useRef<Uint8Array>(undefined)
  const lastDoc = useRef<PreviewDoc>(undefined)

  useEffect(() => {
    if (analysis === undefined) return
    let cancelled = false
    const timer = setTimeout(async () => {
      if (!first.current) setState({ status: 'rendering', doc: lastDoc.current })
      const { renderer, preview } = renderingWorkers()
      let opened: OpenedPreview | undefined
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
        // PDF.js takes ownership of the buffer it reads from.
        opened = await preview.open(result.pdf.slice())
        if (cancelled) {
          void opened.destroy()
          return
        }
        const doc: PreviewDoc = { id: ++nextDocId, preview: opened, sizes: opened.sizes, pageCount: opened.pageCount }
        const previous = lastDoc.current
        lastDoc.current = doc
        performance.measure('wisch:render', { start })
        first.current = false
        last.current = result.pdf
        setState({ status: 'ready', pdf: result.pdf, pages: doc.pageCount, analysis, doc })
        if (previous) setTimeout(() => void previous.preview.destroy().catch(() => {}), 0)
      } catch (error) {
        if (cancelled) {
          if (opened) void opened.destroy()
          return
        }
        first.current = false
        setState({ status: 'failed', message: typstMessage(error), doc: lastDoc.current })
      }
    }, first.current ? 0 : PAUSE_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [analysis])

  // Close the open PDF when the workbench unmounts.
  useEffect(() => () => {
    const doc = lastDoc.current
    lastDoc.current = undefined
    if (doc) void doc.preview.destroy().catch(() => {})
  }, [])

  const doc = 'doc' in state ? state.doc : undefined
  usePagePainter(container, doc)
  return { container, state }
}

/** Typst reports `/main.typ:3:5: error: …`; the generated source's position means nothing to the user. */
function typstMessage(error: unknown) {
  const text = error instanceof Error ? error.message : String(error)
  const line = text.split('\n').find(part => part.includes('error:')) ?? text.split('\n')[0]
  return line.replace(/^.*?error:\s*/, '') || 'The PDF could not be rendered.'
}
