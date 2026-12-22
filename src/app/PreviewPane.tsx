import { useEffect, useState, type MouseEvent as ReactMouseEvent, type RefObject } from 'react'
import type { PreviewState } from './usePreview'
import { useMediaQuery } from './useMediaQuery'

/** The paper-on-desk preview: pages, starting skeleton, error card and header. */
export function PreviewPane({ container, state, title = 'Preview', onPageClick }: {
  container: RefObject<HTMLDivElement | null>
  state: PreviewState
  title?: string
  onPageClick?: (event: ReactMouseEvent<HTMLDivElement>) => void
}) {
  const dark = useMediaQuery('(prefers-color-scheme: dark)')
  // The first sheet settles onto the desk once; later renders just update in place.
  const [entering, setEntering] = useState(true)
  useEffect(() => {
    if (state.status !== 'ready' || !entering) return
    const timer = setTimeout(() => setEntering(false), 380)
    return () => clearTimeout(timer)
  }, [state.status, entering])
  const doc = 'doc' in state ? state.doc : undefined
  return (
    <section
      className="preview"
      aria-label={title === 'Preview' ? 'PDF preview' : `${title} PDF preview`}
      aria-busy={state.status === 'starting' || state.status === 'rendering'}
      data-paper={dark ? 'dim' : 'paper'}
    >
      <div className="preview-head">
        <h2 className="pane-title">{title}</h2>
        {state.status === 'ready' && (
          <span className="preview-meta">{state.pages === 1 ? '1 page' : `${state.pages} pages`}</span>
        )}
      </div>
      {/* Scrollable desk, focusable so keyboard users can scroll the pages. */}
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <div className="preview-desk" tabIndex={0} role="region" aria-label="Preview pages">
        {state.status === 'starting' && (
          <div className="preview-starting">
            <div className="sheet-skeleton" aria-hidden="true">
              <span /><span /><span /><span /><span />
            </div>
            <p className="preview-note">Preparing the typesetter. The first time takes a few seconds.</p>
          </div>
        )}
        {state.status === 'failed' && (
          <div className="preview-error" role="alert">
            <strong>The preview could not be updated.</strong> {state.message}
          </div>
        )}
        {/* Clicking paper text jumps to its source line, so the desk surface is interactive without being a control. */}
        {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
        <div
          className="pages"
          ref={container}
          role="presentation"
          onClick={onPageClick}
          data-enter={entering && state.status === 'ready' ? '' : undefined}
          data-stale={state.status === 'failed' ? '' : undefined}
        >
          {doc?.sizes.map((size, index) => (
            <div
              key={`${doc.id}:${index}`}
              className="page"
              data-page={index + 1}
              style={{ aspectRatio: `${size.width} / ${size.height}` }}
            />
          ))}
        </div>
      </div>
    </section>
  )
}
