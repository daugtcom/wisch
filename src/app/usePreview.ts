import { useEffect, useRef, useState } from 'react'
import type { Analysis, EngineWorkspace } from '../render/engine/workspace'
import type { OpenedPreview, PageSize } from '../render/preview'
import { pdfPreview } from './render'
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
  | { status: 'ready'; pdf: Uint8Array; pages: number; analysis: Analysis; doc: PreviewDoc }
  | { status: 'failed'; message: string; doc?: PreviewDoc }

const PAUSE_MS = 150
let nextDocId = 0

/**
 * Typesets an analysed document with the engine after a short pause. Blank
 * placeholders render as markers and problems never stop the preview. The
 * first render waits for the engine's download, so it has its own state. Page
 * canvases are painted only while their placeholder is in the preview
 * viewport; the PDF stays open for text lookups instead. `failure` is why
 * there is no analysis of the current document.
 */
export function usePreview(engine: EngineWorkspace, analysis: Analysis | undefined, failure?: string) {
  const container = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<PreviewState>({ status: 'starting' })
  const first = useRef(true)
  const lastDoc = useRef<PreviewDoc>(undefined)

  useEffect(() => {
    if (failure !== undefined) {
      first.current = false
      setState({ status: 'failed', message: failure, doc: lastDoc.current })
      return
    }
    if (analysis === undefined) return
    let cancelled = false
    const timer = setTimeout(async () => {
      if (!first.current) setState({ status: 'rendering', doc: lastDoc.current })
      const preview = pdfPreview()
      let opened: OpenedPreview | undefined
      try {
        const start = performance.now()
        const { pdf } = await engine.render(analysis)
        if (cancelled) return
        // PDF.js takes ownership of the buffer it reads from.
        opened = await preview.open(pdf.slice())
        if (cancelled) {
          void opened.destroy()
          return
        }
        const doc: PreviewDoc = { id: ++nextDocId, preview: opened, sizes: opened.sizes, pageCount: opened.pageCount }
        const previous = lastDoc.current
        lastDoc.current = doc
        performance.measure('wisch:render', { start })
        first.current = false
        setState({ status: 'ready', pdf, pages: doc.pageCount, analysis, doc })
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
  }, [engine, analysis, failure])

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
