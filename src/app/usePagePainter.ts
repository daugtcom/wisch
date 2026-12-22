import { useEffect, type RefObject } from 'react'
import type { PreviewDoc } from './usePreview'

/**
 * Draws PDF pages only while their placeholder is in the preview viewport, and
 * releases canvases that scroll away so long documents stay light. Works in the
 * main document and in a Document Picture-in-Picture window.
 */
export function usePagePainter(container: RefObject<HTMLDivElement | null>, doc: PreviewDoc | undefined) {
  useEffect(() => {
    const host = container.current
    if (!host || !doc) return
    const view = host.ownerDocument.defaultView ?? window
    const desk = host.closest('.preview-desk')
    const controllers = new Map<Element, AbortController>()
    const visible = new Set<Element>()
    const targetWidth = () => Math.ceil(host.getBoundingClientRect().width * Math.max(2, view.devicePixelRatio || 1))
    let pixels = targetWidth()

    const release = (page: Element) => {
      const controller = controllers.get(page)
      if (controller) {
        controller.abort()
        controllers.delete(page)
      }
      page.querySelector('canvas')?.remove()
      page.removeAttribute('data-painted')
    }

    const paint = async (page: Element) => {
      const pageNumber = Number((page as HTMLElement).dataset.page)
      if (!pageNumber || controllers.has(page) || !pixels) return
      const controller = new AbortController()
      controllers.set(page, controller)
      try {
        const canvas = await doc.preview.renderPage(pageNumber, controller.signal, pixels)
        if (controller.signal.aborted || !page.isConnected || !page.closest('.pages')) return
        page.replaceChildren(canvas)
        page.setAttribute('data-painted', '')
      } catch (error) {
        const aborted = error instanceof DOMException && error.name === 'AbortError'
        if (!controller.signal.aborted && !aborted) console.warn('Wisch could not draw a preview page.', error)
      } finally {
        if (controllers.get(page) === controller) controllers.delete(page)
      }
    }

    const Observer = view.IntersectionObserver ?? IntersectionObserver
    const observer = new Observer(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          visible.add(entry.target)
          void paint(entry.target)
        } else {
          visible.delete(entry.target)
          release(entry.target)
        }
      }
    }, { root: desk })
    for (const page of host.querySelectorAll('.page')) observer.observe(page)

    // Keep the existing canvas visible until the sharper replacement is ready.
    const resize = () => {
      const next = targetWidth()
      if (next === pixels) return
      pixels = next
      for (const page of visible) {
        controllers.get(page)?.abort()
        controllers.delete(page)
        void paint(page)
      }
    }
    const sizes = new (view.ResizeObserver ?? ResizeObserver)(resize)
    sizes.observe(host)
    view.addEventListener('resize', resize)

    return () => {
      observer.disconnect()
      sizes.disconnect()
      view.removeEventListener('resize', resize)
      for (const controller of controllers.values()) controller.abort()
      controllers.clear()
    }
  }, [doc, container])
}
