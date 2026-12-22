import { useEffect, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent, type RefObject } from 'react'
import { compilerProgress } from './render'
import type { PreviewState } from './usePreview'
import { useDarkMode, useT } from './preferences'

function PreviewLoading() {
  const t = useT()
  const percent = useSyncExternalStore(compilerProgress.subscribe, compilerProgress.read, () => undefined)
  const ready = percent === 100
  return (
    <div className="preview-starting">
      <p className="preview-note" role="status">{ready ? t('Typesetting your document…', 'Dokument wird gesetzt…') : t('Loading the PDF engine…', 'PDF-Engine wird geladen…')}</p>
      {!ready && <>
        <progress aria-label={t('PDF engine loading', 'PDF-Engine wird geladen')} value={percent} max={100} />
        <span>{t('About 10 MiB on first use', 'Beim ersten Mal etwa 10 MiB')}{percent !== undefined && ` (${percent}%)`}</span>
      </>}
      <span>{t('You can keep editing.', 'Du kannst weiterbearbeiten.')}</span>
    </div>
  )
}

/** The paper-on-desk preview: pages, loading progress, error card and header. */
export function PreviewPane({ container, state, title = 'Preview', onPageClick, canOpenPdf, lang }: {
  container: RefObject<HTMLDivElement | null>
  state: PreviewState
  title?: string
  lang?: string
  canOpenPdf?: boolean
  onPageClick?: (event: ReactMouseEvent<HTMLDivElement>) => void
}) {
  const t = useT()
  const dark = useDarkMode()
  const [zoom, setZoom] = useState(100)
  const pane = useRef<HTMLElement>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [fullscreenAvailable, setFullscreenAvailable] = useState(false)
  useEffect(() => {
    setFullscreenAvailable(Boolean(document.fullscreenEnabled))
    const changed = () => setFullscreen(document.fullscreenElement === pane.current)
    document.addEventListener('fullscreenchange', changed)
    return () => document.removeEventListener('fullscreenchange', changed)
  }, [])
  const fullscreenLabel = fullscreen ? t('Exit fullscreen', 'Vollbild verlassen') : t('View fullscreen', 'Vollbild anzeigen')
  async function toggleFullscreen() {
    try {
      if (fullscreen) await document.exitFullscreen()
      else await pane.current?.requestFullscreen()
    } catch {
      setFullscreenAvailable(false)
    }
  }
  function openPdf() {
    if (!canOpenPdf || state.status !== 'ready') return
    const url = URL.createObjectURL(new Blob([state.pdf.slice()], { type: 'application/pdf' }))
    window.open(url, '_blank', 'noopener,noreferrer')
    // Let the browser's PDF viewer acquire the snapshot before releasing it.
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }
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
      ref={pane}
      className="preview"
      lang={lang}
      aria-label={title === t('Preview', 'Vorschau') ? t('PDF preview', 'PDF-Vorschau') : t(`${title} PDF preview`, `${title} PDF-Vorschau`)}
      aria-busy={state.status === 'starting' || state.status === 'rendering'}
      data-paper={dark ? 'dim' : 'paper'}
    >
      <div className="preview-head">
        <h2 className="pane-title">{title === 'Preview' ? t('Preview', 'Vorschau') : title}</h2>
        {doc && (
          <div className="preview-tools">
            <span className="preview-meta">{doc.pageCount === 1 ? t('1 page', '1 Seite') : t(`${doc.pageCount} pages`, `${doc.pageCount} Seiten`)}</span>
            <button type="button" aria-label={t('Zoom out', 'Verkleinern')} disabled={zoom <= 50} onClick={() => setZoom(zoom - 25)}>−</button>
            <button type="button" aria-label={t('Fit to width', 'An Breite anpassen')} title={t('Fit to width', 'An Breite anpassen')} onClick={() => setZoom(100)}>
              {zoom === 100 ? t('Fit', 'Breite') : `${zoom}%`}
            </button>
            <button type="button" aria-label={t('Zoom in', 'Vergrößern')} disabled={zoom >= 250} onClick={() => setZoom(zoom + 25)}>+</button>
            {fullscreenAvailable && (
              <button type="button" title={fullscreenLabel} aria-label={fullscreenLabel} onClick={() => void toggleFullscreen()}>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d={fullscreen ? 'M2 5h3V2m6 0v3h3m0 6h-3v3m-6 0v-3H2' : 'M2 6V2h4m4 0h4v4m0 4v4h-4m-4 0H2v-4'} />
                </svg>
              </button>
            )}
            {canOpenPdf !== undefined && (
              <button type="button" title={t('Open PDF in new tab', 'PDF in neuem Tab öffnen')} aria-label={t('Open PDF in new tab', 'PDF in neuem Tab öffnen')} disabled={!canOpenPdf} onClick={openPdf}>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M7 3H2v11h11V9M10 2h4v4M14 2 7 9" />
                </svg>
              </button>
            )}
          </div>
        )}
      </div>
      {/* Scrollable desk, focusable so keyboard users can scroll the pages. */}
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <div className="preview-desk" tabIndex={0} role="region" aria-label={t('Preview pages', 'Vorschauseiten')}>
        {state.status === 'starting' && <PreviewLoading />}
        {state.status === 'failed' && (
          <div className="preview-error" role="alert">
            <strong>{t('The preview could not be updated.', 'Die Vorschau konnte nicht aktualisiert werden.')}</strong> {state.message}
          </div>
        )}
        {/* Clicking paper text jumps to its source line, so the desk surface is interactive without being a control. */}
        {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
        <div
          className="pages"
          style={{ width: `${zoom}%` }}
          ref={container}
          role="presentation"
          onClick={fullscreen ? undefined : onPageClick}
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
