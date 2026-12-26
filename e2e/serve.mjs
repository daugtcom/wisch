import { createReadStream, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { gzipSync } from 'node:zlib'

const root = resolve('dist/client')
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
}
const compressible = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.wasm'])
const compressed = new Map()

/** The build directory is immutable while the server runs, so gzip once per file. */
function gzipped(file, data) {
  let body = compressed.get(file)
  if (!body) {
    body = gzipSync(data)
    compressed.set(file, body)
  }
  return body
}

createServer((req, res) => {
  let file
  try {
    file = resolve(root, `.${decodeURIComponent(req.url.split('?')[0])}`)
  } catch {
    return res.writeHead(400).end()
  }
  if (!file.startsWith(root + sep) || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
    file = resolve(root, '_shell.html')
  }
  const extension = extname(file)
  res.setHeader('Content-Type', types[extension] ?? 'application/octet-stream')
  if (extension === '.wasm' && req.url.endsWith('?invalid-gzip')) {
    return res.setHeader('Content-Encoding', 'gzip').end('not a gzip stream')
  }
  // Like Cloudflare Pages, compress text and WASM assets when the browser accepts gzip.
  const encoding = req.headers['accept-encoding'] ?? ''
  const useGzip = compressible.has(extension) && /\bgzip\b/.test(encoding)
  if (useGzip) {
    res.setHeader('Content-Encoding', 'gzip')
    res.setHeader('Vary', 'Accept-Encoding')
  }
  // `/sw.js?next` stands in for a later deploy: the same app with a new cache version.
  if (req.url === '/sw.js?next') {
    const body = readFileSync(file, 'utf8').replace(/"version":"(\w+)"/, '"version":"$1next"')
    if (useGzip) return res.end(gzipped(`${file}?next`, body))
    return res.end(body)
  }
  if (useGzip) {
    return res.end(gzipped(file, readFileSync(file)))
  }
  createReadStream(file).on('error', () => res.destroy()).pipe(res)
}).listen(Number(process.env.E2E_PORT ?? 9999), '127.0.0.1')
