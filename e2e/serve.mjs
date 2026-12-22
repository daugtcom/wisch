import { createReadStream, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'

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
  const contentType = /\.wasm(\.part\d+)?$/.test(file) ? types['.wasm'] : types[extname(file)]
  res.setHeader('Content-Type', contentType ?? 'application/octet-stream')
  createReadStream(file).on('error', () => res.destroy()).pipe(res)
}).listen(Number(process.env.E2E_PORT ?? 9999), '127.0.0.1')
