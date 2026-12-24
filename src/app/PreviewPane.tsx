import { useEffect, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { compilerProgress, rustSelected } from './render'
import type { PreviewDoc, PreviewState } from './usePreview'
import { useDarkMode, usePreferences, useT } from './preferences'
import { usePagePainter } from './usePagePainter'

function PreviewLoading() {
  const t = useT()
  const percent = useSyncExternalStore(compilerProgress.subscribe, compilerProgress.read, () => undefined)
  const ready = percent === 100
  return (
    <div className="preview-starting">
      <p className="preview-note" role="status">{ready ? t('Typesetting your document…', 'Dokument wird gesetzt…') : t('Loading the PDF engine…', 'PDF-Engine wird geladen…')}</p>
      {!ready && <>
        <progress aria-label={t('PDF engine loading', 'PDF-Engine wird geladen')} value={percent} max={100} />
        <span>{rustSelected()
          ? t('About 9 MiB on first use', 'Beim ersten Mal etwa 9 MiB')
          : t('About 10 MiB on first use', 'Beim ersten Mal etwa 10 MiB')}{percent !== undefined && ` (${percent}%)`}</span>
      </>}
      <span>{t('You can keep editing.', 'Du kannst weiterbearbeiten.')}</span>
    </div>
  )
}

type ZoomMode = 'width' | 'height' | 'manual'
type PaperMode = 'paper' | 'dim' | 'dark'

/** Fits pages to the desk height when asked, recalculating as the desk resizes. */
function usePreviewZoom(desk: RefObject<HTMLDivElement | null>, doc: PreviewDoc | undefined, mode: ZoomMode, manual: number) {
  const [fitHeight, setFitHeight] = useState(100)
  useEffect(() => {
    const host = desk.current
    if (!host || !doc || mode !== 'height') return
    const view = host.ownerDocument.defaultView ?? window
    const measure = () => {
      const style = view.getComputedStyle(host)
      const width = host.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      const height = host.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
      const ratio = Math.max(...doc.sizes.map(size => size.height / size.width))
      if (width <= 0 || height <= 0 || !Number.isFinite(ratio) || ratio <= 0) return
      setFitHeight(Math.max(10, Math.min(250, ((height - 1) / (width * ratio)) * 100)))
    }
    measure()
    const observer = new (view.ResizeObserver ?? ResizeObserver)(measure)
    observer.observe(host)
    return () => observer.disconnect()
  }, [desk, doc, mode])
  return mode === 'width' ? 100 : mode === 'height' ? fitHeight : manual
}

/** Zoom out, fit toggle and zoom in, shared by the main preview and the PiP window. */
function ZoomButtons({ zoom, mode, onModeChange, onManualZoom }: {
  zoom: number
  mode: ZoomMode
  onModeChange: (mode: ZoomMode) => void
  onManualZoom: (zoom: number) => void
}) {
  const t = useT()
  const label = mode === 'width' ? t('Width', 'Breite') : mode === 'height' ? t('Height', 'Höhe') : `${Math.round(zoom)}%`
  const next = mode === 'width' ? t('Fit to height', 'An Höhe anpassen') : t('Fit to width', 'An Breite anpassen')
  return (
    <>
      <button type="button" aria-label={t('Zoom out', 'Verkleinern')} disabled={zoom <= 50} onClick={() => {
        onModeChange('manual')
        onManualZoom(Math.min(250, Math.max(50, Math.floor((zoom - 25) / 25) * 25)))
      }}>−</button>
      <button type="button" aria-label={label} title={next} onClick={() => onModeChange(mode === 'width' ? 'height' : 'width')}>
        {label}
      </button>
      <button type="button" aria-label={t('Zoom in', 'Vergrößern')} disabled={zoom >= 250} onClick={() => {
        onModeChange('manual')
        onManualZoom(Math.min(250, Math.max(50, Math.ceil((zoom + 25) / 25) * 25)))
      }}>+</button>
    </>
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
  const { darkPdf } = usePreferences()
  const [zoomMode, setZoomMode] = useState<ZoomMode>('width')
  const [manualZoom, setManualZoom] = useState(100)
  const desk = useRef<HTMLDivElement>(null)
  const doc = 'doc' in state ? state.doc : undefined
  const zoom = usePreviewZoom(desk, doc, zoomMode, manualZoom)
  const paper: PaperMode = dark ? (darkPdf ? 'dark' : 'dim') : 'paper'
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
  const [pipWindow, setPipWindow] = useState<Window | null>(null)
  const [pipAvailable, setPipAvailable] = useState(false)
  const pipRef = useRef<Window | null>(null)
  useEffect(() => {
    setPipAvailable(typeof window !== 'undefined' && 'documentPictureInPicture' in window)
    return () => {
      try { pipRef.current?.close() } catch { /* already closed */ }
      pipRef.current = null
    }
  }, [])
  const heading = title === 'Preview' ? t('Preview', 'Vorschau') : title
  const pipLabel = pipWindow ? t('Close picture-in-picture', 'Bild-im-Bild schließen') : t('Open in picture-in-picture', 'In Bild-im-Bild öffnen')
  useEffect(() => {
    const pip = pipWindow
    if (!pip || pip.closed) return
    const sync = () => syncPipDocument(pip, heading)
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'lang', 'style'] })
    return () => observer.disconnect()
  }, [pipWindow, dark, heading])
  async function togglePip() {
    const open = pipRef.current
    if (open && !open.closed) {
      open.close()
      return
    }
    try {
      const pip = await window.documentPictureInPicture!.requestWindow({ width: 700, height: 900 })
      pip.document.documentElement.style.background = getComputedStyle(document.documentElement).getPropertyValue('--desk')
      await copyStylesTo(pip)
      if (pip.closed) return
      pip.addEventListener('pagehide', () => {
        if (pipRef.current !== pip) return
        pipRef.current = null
        setPipWindow(null)
      }, { once: true })
      pipRef.current = pip
      setPipWindow(pip)
    } catch {
      // Document PiP is a progressive enhancement; a refusal leaves the preview as it was.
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
  return (
    <>
    <section
      ref={pane}
      className="preview"
      lang={lang}
      aria-label={title === t('Preview', 'Vorschau') ? t('PDF preview', 'PDF-Vorschau') : t(`${title} PDF preview`, `${title} PDF-Vorschau`)}
      aria-busy={state.status === 'starting' || state.status === 'rendering'}
      data-paper={paper}
    >
      <div className="preview-head">
        <h2 className="pane-title">{title === 'Preview' ? t('Preview', 'Vorschau') : title}</h2>
        {doc && (
          <div className="preview-tools">
            <span className="preview-meta">{doc.pageCount === 1 ? t('1 page', '1 Seite') : t(`${doc.pageCount} pages`, `${doc.pageCount} Seiten`)}</span>
            <ZoomButtons zoom={zoom} mode={zoomMode} onModeChange={setZoomMode} onManualZoom={setManualZoom} />
            {fullscreenAvailable && (
              <button type="button" title={fullscreenLabel} aria-label={fullscreenLabel} onClick={() => void toggleFullscreen()}>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d={fullscreen ? 'M2 5h3V2m6 0v3h3m0 6h-3v3m-6 0v-3H2' : 'M2 6V2h4m4 0h4v4m0 4v4h-4m-4 0H2v-4'} />
                </svg>
              </button>
            )}
            {pipAvailable && (
              <button type="button" title={pipLabel} aria-label={pipLabel} data-active={pipWindow !== null ? '' : undefined} onClick={() => void togglePip()}>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="2" y="3" width="12" height="10" rx="1.5" />
                  <rect x="7" y="7.5" width="5" height="3.5" rx="0.75" fill="currentColor" stroke="none" />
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
      <div className="preview-desk" ref={desk} tabIndex={0} role="region" aria-label={t('Preview pages', 'Vorschauseiten')}>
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
    {pipWindow && createPortal(
      <PipPreview
        state={state}
        zoomMode={zoomMode}
        setZoomMode={setZoomMode}
        manualZoom={manualZoom}
        setManualZoom={setManualZoom}
        paper={paper}
        lang={lang}
        title={title}
      />,
      pipWindow.document.body,
    )}
    </>
  )
}

function syncPipDocument(pip: Window, heading: string) {
  if (pip.closed) return
  const root = pip.document.documentElement
  const main = document.documentElement
  if (main.dataset.theme) root.dataset.theme = main.dataset.theme
  else delete root.dataset.theme
  root.lang = main.lang
  root.style.colorScheme = main.style.colorScheme
  pip.document.title = `${heading} · Wisch`
}

/** Copies stylesheets into the separate PiP document; links stay absolute through a base URL. */
async function copyStylesTo(target: Window) {
  const doc = target.document
  const base = doc.createElement('base')
  base.href = document.baseURI
  doc.head.append(base)
  const loading: Promise<void>[] = []
  for (const sheet of Array.from(document.styleSheets)) {
    const owner = sheet.ownerNode
    if (owner instanceof HTMLLinkElement) {
      const link = owner.cloneNode(true) as HTMLLinkElement
      loading.push(new Promise<void>(resolve => {
        link.addEventListener('load', () => resolve(), { once: true })
        link.addEventListener('error', () => resolve(), { once: true })
      }))
      doc.head.append(link)
      continue
    }
    if (owner instanceof HTMLStyleElement) {
      doc.head.append(owner.cloneNode(true))
      continue
    }
    try {
      const style = doc.createElement('style')
      style.textContent = Array.from(sheet.cssRules).map(rule => rule.cssText).join('\n')
      doc.head.append(style)
    } catch {
      // Cross-origin stylesheets cannot be read; they do not style the preview.
    }
  }
  if (loading.length > 0) {
    await Promise.race([Promise.all(loading), new Promise<void>(resolve => setTimeout(resolve, 1000))])
  }
}

/** The same live preview, rendered into a Document Picture-in-Picture window. */
function PipPreview({ state, zoomMode, setZoomMode, manualZoom, setManualZoom, paper, lang, title }: {
  state: PreviewState
  zoomMode: ZoomMode
  setZoomMode: (mode: ZoomMode) => void
  manualZoom: number
  setManualZoom: (zoom: number) => void
  paper: PaperMode
  lang?: string
  title: string
}) {
  const t = useT()
  const container = useRef<HTMLDivElement>(null)
  const desk = useRef<HTMLDivElement>(null)
  const doc = 'doc' in state ? state.doc : undefined
  const zoom = usePreviewZoom(desk, doc, zoomMode, manualZoom)
  usePagePainter(container, doc)
  const heading = title === 'Preview' ? t('Preview', 'Vorschau') : title
  return (
    <section
      className="preview pip-preview"
      lang={lang}
      aria-label={t('PDF preview', 'PDF-Vorschau')}
      aria-busy={state.status === 'starting' || state.status === 'rendering'}
      data-paper={paper}
    >
      <h2 className="visually-hidden">{heading}</h2>
      {doc && (
        <div className="preview-head pip-bar">
          <div className="preview-tools">
            <span className="preview-meta">{doc.pageCount === 1 ? t('1 page', '1 Seite') : t(`${doc.pageCount} pages`, `${doc.pageCount} Seiten`)}</span>
            <ZoomButtons zoom={zoom} mode={zoomMode} onModeChange={setZoomMode} onManualZoom={setManualZoom} />
          </div>
        </div>
      )}
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <div className="preview-desk" ref={desk} tabIndex={0} role="region" aria-label={t('Preview pages', 'Vorschauseiten')}>
        {state.status === 'starting' && <PreviewLoading />}
        {state.status === 'failed' && (
          <div className="preview-error" role="alert">
            <strong>{t('The preview could not be updated.', 'Die Vorschau konnte nicht aktualisiert werden.')}</strong> {state.message}
          </div>
        )}
        <div className="pages" style={{ width: `${zoom}%` }} ref={container} role="presentation" data-stale={state.status === 'failed' ? '' : undefined}>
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
