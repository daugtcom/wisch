import { getDocument, GlobalWorkerOptions, PDFWorker, Util, type PDFPageProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = workerUrl

export interface PageImageOptions {
  /** Target width of each page image in pixels; defaults to 700. */
  width?: number
  /** Maximum number of pages to paint; defaults to 6. */
  maxPages?: number
  /** JPEG quality between 0 and 1; defaults to 0.82. */
  quality?: number
}

/** Stable text coordinates for source jumps, independent of raster resolution. */
export const PREVIEW_SCALE = 1.5

export interface PageSize {
  width: number
  height: number
}

/** One text run on a page, positioned in viewport pixels at `PREVIEW_SCALE`. */
export interface PageTextItem {
  str: string
  x: number
  y: number
  width: number
  height: number
}

export interface PageTextLayout {
  width: number
  height: number
  /** Text runs in reading order, in viewport pixels. */
  items: PageTextItem[]
}

/**
 * An opened PDF ready for lazy previewing. Pages are drawn only when asked,
 * and page text is extracted on demand, so a long document costs nothing
 * until the reader scrolls to a page or clicks it.
 */
export interface OpenedPreview {
  pageCount: number
  sizes: PageSize[]
  /** Paints `pageNumber` (1-based) into a fresh canvas; rejects with AbortError when `signal` aborts. */
  renderPage(pageNumber: number, signal?: AbortSignal, pixelWidth?: number): Promise<HTMLCanvasElement>
  /** Text runs of `pageNumber` with positions, cached per page. */
  getTextLayout(pageNumber: number): Promise<PageTextLayout>
  destroy(): Promise<void>
}

function abortError() {
  return new DOMException('The page render was cancelled.', 'AbortError')
}

export function createPreview() {
  const worker = new PDFWorker()

  async function open(data: Uint8Array): Promise<OpenedPreview> {
    const task = getDocument({ data, worker })
    const pdf = await task.promise
    const pageCache = new Map<number, Promise<PDFPageProxy>>()
    const textCache = new Map<number, Promise<PageTextLayout>>()

    const getPage = (pageNumber: number) => {
      let page = pageCache.get(pageNumber)
      if (!page) {
        page = pdf.getPage(pageNumber)
        pageCache.set(pageNumber, page)
      }
      return page
    }

    // Every page's viewport at scale 1 reserves the placeholder's aspect ratio.
    const sizes = await Promise.all(
      Array.from({ length: pdf.numPages }, async (_, index) => {
        const page = await getPage(index + 1)
        const viewport = page.getViewport({ scale: 1 })
        return { width: viewport.width, height: viewport.height }
      }),
    )

    async function renderPage(pageNumber: number, signal?: AbortSignal, pixelWidth?: number): Promise<HTMLCanvasElement> {
      if (signal?.aborted) throw abortError()
      const page = await getPage(pageNumber)
      if (signal?.aborted) throw abortError()
      const { width, height } = sizes[pageNumber - 1]
      // Bound backing-store memory for oversized sheets and high zoom.
      const scale = Math.min(pixelWidth ? pixelWidth / width : PREVIEW_SCALE,
        Math.sqrt(8_000_000 / (width * height)), 8192 / Math.max(width, height))
      const viewport = page.getViewport({ scale })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      canvas.setAttribute('role', 'img')
      canvas.setAttribute('aria-label', `Page ${pageNumber}`)
      canvas.style.width = '100%'
      canvas.style.height = '100%'
      const render = page.render({ canvas, viewport })
      const cancel = () => render.cancel()
      signal?.addEventListener('abort', cancel, { once: true })
      try {
        // PDF.js rasterises in requestAnimationFrame slices, keeping the main thread free.
        await render.promise
        return canvas
      } catch (error) {
        if (signal?.aborted) throw abortError()
        throw error
      } finally {
        signal?.removeEventListener('abort', cancel)
      }
    }

    async function getTextLayout(pageNumber: number): Promise<PageTextLayout> {
      let layout = textCache.get(pageNumber)
      if (!layout) {
        layout = (async () => {
          const page = await getPage(pageNumber)
          const viewport = page.getViewport({ scale: PREVIEW_SCALE })
          const content = await page.getTextContent()
          const items: PageTextItem[] = []
          for (const raw of content.items) {
            if (!('str' in raw) || raw.str.length === 0) continue
            const tx = Util.transform(viewport.transform, raw.transform)
            const height = Math.hypot(tx[2], tx[3]) || Math.abs(raw.height) * viewport.scale
            if (height === 0) continue
            items.push({
              str: raw.str,
              // `tx[5]` is the baseline; lift the box to the glyph tops.
              x: tx[4],
              y: tx[5] - height * 0.8,
              width: raw.width * viewport.scale,
              height,
            })
          }
          return { width: viewport.width, height: viewport.height, items }
        })()
        textCache.set(pageNumber, layout)
      }
      return layout
    }

    return {
      pageCount: pdf.numPages,
      sizes,
      renderPage,
      getTextLayout,
      async destroy() {
        pageCache.clear()
        textCache.clear()
        await task.destroy()
      },
    }
  }

  /** Renders the first `maxPages` pages as small JPEG images. */
  async function pageImages(data: Uint8Array, options: PageImageOptions = {}) {
    const width = options.width ?? 700
    const maxPages = options.maxPages ?? 6
    const quality = options.quality ?? 0.82
    const task = getDocument({ data, worker })
    try {
      const pdf = await task.promise
      const count = Math.min(pdf.numPages, maxPages)
      const images: Uint8Array[] = []
      for (let n = 1; n <= count; n++) {
        const page = await pdf.getPage(n)
        const base = page.getViewport({ scale: 1 })
        const viewport = page.getViewport({ scale: width / base.width })
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(viewport.width)
        canvas.height = Math.round(viewport.height)
        await page.render({ canvas, viewport }).promise
        const blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            result => result ? resolve(result) : reject(new Error('The page image could not be encoded.')),
            'image/jpeg',
            quality,
          )
        })
        images.push(new Uint8Array(await blob.arrayBuffer()))
      }
      return images
    } finally {
      await task.destroy()
    }
  }

  return { open, pageImages, dispose: () => worker.destroy() }
}
