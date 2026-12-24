/**
 * Downloads a WASM module that the build may have split into parts below the
 * host's file limit, and joins them. The parts are same-origin, immutable
 * assets, so the browser caches them.
 */
export async function fetchWasm(urls: string[], size: number, onPercent: (percent: number) => void) {
  // Streams expose decoded bytes, even when Content-Length is compressed.
  let loaded = 0
  let percent = -1
  const report = (count: number) => {
    loaded += count
    const next = Math.floor(100 * loaded / size)
    if (next === percent) return
    percent = next
    onPercent(percent)
  }
  report(0)
  const parts = await Promise.all(urls.map(async url => {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`Failed to fetch ${url}: ${response.status}`)
    if (!response.body) throw new Error('Empty typesetter download')
    const stream = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        report(chunk.byteLength)
        controller.enqueue(chunk)
      },
    }))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  }))
  const bytes = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0))
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.byteLength
  }
  return bytes
}
