import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Plugin } from 'vite'

const template = readFileSync(new URL('./service-worker.js', import.meta.url), 'utf8')

/**
 * Writes `/sw.js` into the client build with the list of files to precache:
 * the SPA shell and every emitted asset (scripts, styles, fonts and the split
 * Typst compiler parts). The cache version hashes that list, whose names carry
 * content hashes, together with the worker source. Dev builds get no worker.
 */
export function serviceWorkerPlugin(): Plugin {
  return {
    name: 'wisch:service-worker',
    apply: 'build',
    applyToEnvironment(environment) {
      return environment.name === 'client'
    },
    writeBundle(options) {
      const dir = options.dir
      if (!dir) return
      const assets = readdirSync(join(dir, 'assets'), { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile())
        .map(entry => `/${join(entry.parentPath, entry.name).slice(dir.length + 1).split('\\').join('/')}`)
        // Only visitors who choose the experimental engine download it; the
        // worker caches it when they do.
        .filter(path => !path.includes('wisch_core_bg'))
        .sort()
      const precache = ['/_shell.html', ...assets]
      const version = createHash('sha256').update(template).update(precache.join('\n')).digest('hex').slice(0, 12)
      writeFileSync(join(dir, 'sw.js'), `self.wischServiceWorker = ${JSON.stringify({ version, precache })}\n${template}`)
    },
  }
}
