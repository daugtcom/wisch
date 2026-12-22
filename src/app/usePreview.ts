import { useEffect, useRef, useState } from 'react'
import { DEFAULT_BUILTIN_THEME, type BuiltinThemeId } from '../core/theme'
import { loadBuiltinThemeFonts } from '../render/builtin-fonts'
import { renderingWorkers } from './render'

export type PreviewState =
  | { status: 'starting' }
  | { status: 'rendering'; pdf?: Uint8Array }
  | { status: 'ready'; pdf: Uint8Array; pages: number }
  | { status: 'failed'; message: string; pdf?: Uint8Array }

const PAUSE_MS = 400

/**
 * Renders `typst` into `container` after a pause in typing. The first render
 * also downloads the Typst compiler, so it gets its own state.
 */
export function usePreview(typst: string | undefined, theme: BuiltinThemeId = DEFAULT_BUILTIN_THEME) {
  const container = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<PreviewState>({ status: 'starting' })
  const first = useRef(true)
  const last = useRef<Uint8Array>(undefined)

  useEffect(() => {
    if (typst === undefined) return
    let cancelled = false
    const timer = setTimeout(async () => {
      if (!first.current) setState({ status: 'rendering', pdf: last.current })
      const { renderer, preview } = renderingWorkers()
      try {
        const fonts = await loadBuiltinThemeFonts(theme)
        if (cancelled) return
        const bytes = await renderer.renderPdf(typst, {}, fonts)
        if (cancelled) return
        // PDF.js takes ownership of the buffer it paints from.
        const pages = await preview.paint(bytes.slice())
        if (cancelled) return
        container.current?.replaceChildren(...pages)
        first.current = false
        last.current = bytes
        setState({ status: 'ready', pdf: bytes, pages: pages.length })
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
  }, [typst, theme])

  return { container, state }
}

/** Typst reports `/main.typ:3:5: error: …`; the generated source's position means nothing to the user. */
function typstMessage(error: unknown) {
  const text = error instanceof Error ? error.message : String(error)
  const line = text.split('\n').find(part => part.includes('error:')) ?? text.split('\n')[0]
  return line.replace(/^.*?error:\s*/, '') || 'The PDF could not be rendered.'
}
