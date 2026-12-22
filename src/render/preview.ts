import { getDocument, GlobalWorkerOptions, PDFWorker } from 'pdfjs-dist'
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

export function createPreview() {
  const worker = new PDFWorker()

  async function paint(data: Uint8Array) {
    const task = getDocument({ data, worker })
    try {
      const pdf = await task.promise
      const pages = []
      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n)
        const viewport = page.getViewport({ scale: 1.5 })
        const canvas = document.createElement('canvas')
        canvas.setAttribute('role', 'img')
        canvas.setAttribute('aria-label', `Page ${n}`)
        canvas.width = viewport.width
        canvas.height = viewport.height
        canvas.style.width = '100%'
        await page.render({ canvas, viewport }).promise
        pages.push(canvas)
      }
      return pages
    } finally {
      await task.destroy()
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

  return { paint, pageImages, dispose: () => worker.destroy() }
}
