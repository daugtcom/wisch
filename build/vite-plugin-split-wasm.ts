import { statSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { Plugin } from 'vite'

const VIRTUAL_MODULE_ID = 'virtual:wisch-typst-wasm'
const RESOLVED_VIRTUAL_MODULE_ID = `\0${VIRTUAL_MODULE_ID}`
const WASM_SPECIFIER = '@myriaddreamin/typst-ts-web-compiler/wasm'

/** Cloudflare Pages rejects any single file larger than 25 MiB. */
const PAGES_FILE_LIMIT = 25 * 1024 * 1024
/** Split parts stay below 24 MiB, leaving headroom under the Pages limit. */
const PART_LIMIT = 24 * 1024 * 1024
/**
 * The Rust engine sits just under the Pages limit and grows with the core. It
 * is always split, so joining the parts is tested before it has to work.
 */
const RUST_PART_LIMIT = 16 * 1024 * 1024

/** How many parts a WASM file of `bytes` is split into in production. */
export function wasmPartCount(fileName: string, bytes: number) {
  if (fileName.includes('wisch_core_bg')) return Math.ceil(bytes / RUST_PART_LIMIT)
  return bytes > PAGES_FILE_LIMIT ? Math.ceil(bytes / PART_LIMIT) : 1
}

/** Source of a function returning the URLs that hold the WASM at `url`. */
export function partUrlsFunction(count: number) {
  return count === 1
    ? 'url => [url]'
    : `url => Array.from({ length: ${count} }, (_, index) => \`\${url}.part\${index}\`)`
}

const wasmPath = createRequire(import.meta.url).resolve(WASM_SPECIFIER)

/**
 * Cloudflare Pages limits files to 25 MiB, while the Typst compiler WASM is
 * about 27 MiB. In a production build, split that emitted `.wasm` asset into
 * sequential `.wasm.partN` assets and tell the worker to fetch them in order.
 * Dev serves the single untouched WASM file.
 */
export function splitWasmPlugin(): Plugin {
  let isBuild = false

  return {
    name: 'wisch:split-wasm',
    applyToEnvironment(environment) {
      return environment.name === 'client'
    },
    configResolved(config) {
      isBuild = config.command === 'build'
    },
    resolveId(id) {
      if (id === VIRTUAL_MODULE_ID) return RESOLVED_VIRTUAL_MODULE_ID
    },
    load(id) {
      if (id !== RESOLVED_VIRTUAL_MODULE_ID) return
      const bytes = statSync(wasmPath).size
      const count = isBuild ? wasmPartCount(wasmPath, bytes) : 1
      return `export const wasmSize = ${bytes}\nexport default ${partUrlsFunction(count)}\n`
    },
    generateBundle(_options, bundle) {
      if (!isBuild) return
      for (const [fileName, output] of Object.entries(bundle)) {
        if (output.type !== 'asset' || !fileName.endsWith('.wasm')) continue
        if (typeof output.source === 'string') continue
        const count = wasmPartCount(fileName, output.source.byteLength)
        if (count === 1) continue

        const bytes = Buffer.from(output.source)
        const partSize = Math.ceil(bytes.byteLength / count)
        for (let index = 0; index < count; index++) {
          const start = index * partSize
          const end = Math.min(start + partSize, bytes.byteLength)
          this.emitFile({
            type: 'asset',
            fileName: `${fileName}.part${index}`,
            source: bytes.subarray(start, end),
          })
        }
        delete bundle[fileName]
        this.info?.(`Split ${fileName} (${bytes.byteLength} bytes) into ${count} parts`)
      }
    },
  }
}
