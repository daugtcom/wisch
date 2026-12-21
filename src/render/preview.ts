import { getDocument, GlobalWorkerOptions, PDFWorker } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = workerUrl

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

  return { paint, dispose: () => worker.destroy() }
}
