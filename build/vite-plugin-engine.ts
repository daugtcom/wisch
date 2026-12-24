import { statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

const GLUE = 'virtual:wisch-engine-glue'
const WASM = 'virtual:wisch-engine-wasm'
const PARTS = `\0${WASM}`

/**
 * The module sits just under the 25 MiB per file that Cloudflare Pages accepts
 * and grows with the core, so production splits it into parts well below that.
 */
const PART_LIMIT = 16 * 1024 * 1024

const glue = fileURLToPath(new URL('../target/wasm-pkg/wisch_core.js', import.meta.url))
const wasm = fileURLToPath(new URL('../target/wasm-pkg/wisch_core_bg.wasm', import.meta.url))

let built = false

/**
 * Builds the Rust engine once, at the start of `vite` and `vite build`, and
 * serves it to the app. Changes to Rust code need a restart of the dev server.
 */
export function enginePlugin(): Plugin {
  let isBuild = false
  return {
    name: 'wisch:engine',
    async configResolved(config) {
      isBuild = config.command === 'build'
      if (built) return
      const { buildWasm } = await import('../scripts/wasm-build.mjs')
      buildWasm()
      built = true
    },
    resolveId(id) {
      if (id === GLUE) return glue
      if (id === WASM) return PARTS
    },
    load(id) {
      if (id !== PARTS) return
      const size = statSync(wasm).size
      const count = isBuild ? Math.ceil(size / PART_LIMIT) : 1
      const urls = count === 1
        ? '[url]'
        : `Array.from({ length: ${count} }, (_, index) => \`\${url}.part\${index}\`)`
      return [
        `import url from ${JSON.stringify(`${wasm}?url`)}`,
        `export const wasmSize = ${size}`,
        `export const wasmUrls = ${urls}`,
      ].join('\n')
    },
    generateBundle(_options, bundle) {
      if (!isBuild) return
      for (const [fileName, output] of Object.entries(bundle)) {
        if (output.type !== 'asset' || !fileName.endsWith('.wasm') || typeof output.source === 'string') continue
        const bytes = Buffer.from(output.source)
        const count = Math.ceil(bytes.byteLength / PART_LIMIT)
        if (count === 1) continue
        const partSize = Math.ceil(bytes.byteLength / count)
        for (let index = 0; index < count; index++) {
          const part = bytes.subarray(index * partSize, (index + 1) * partSize)
          this.emitFile({ type: 'asset', fileName: `${fileName}.part${index}`, source: part })
        }
        delete bundle[fileName]
        this.info?.(`Split ${fileName} (${bytes.byteLength} bytes) into ${count} parts`)
      }
    },
  }
}
