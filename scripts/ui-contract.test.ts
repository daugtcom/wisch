import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describeStorageProvider } from '../src/core/storage/contract'
import { openHttpWorkspace } from '../src/storage/http'
import { startUi } from './ui-server'

const binary = process.env.WISCH_BIN ?? 'target/debug/wisch'
// The API needs no web app; a placeholder stands in for it.
const assets = fileURLToPath(new URL('../target/ui-test-assets', import.meta.url))

describeStorageProvider('wisch ui', async () => {
  await mkdir(assets, { recursive: true })
  await writeFile(join(assets, '_shell.html'), '')
  const ui = await startUi(binary, ['--assets', assets])
  let stopped = false
  const stop = async () => {
    if (stopped) return
    stopped = true
    await ui.stop()
  }
  const session = await fetch(`${ui.origin}/api/session`, {
    method: 'POST', headers: { Origin: ui.origin, Authorization: `Bearer ${ui.token}` },
  })
  const { token } = await session.json() as { token: string }
  return {
    provider: openHttpWorkspace({
      base: ui.origin,
      token,
      pollInterval: 50,
      // A browser adds `Origin` itself.
      fetch: (url, init) => fetch(url, { ...init, headers: { ...init.headers as Record<string, string>, Origin: ui.origin } }),
    }),
    outside: {
      async write(path, bytes) {
        await mkdir(dirname(join(ui.folder, path)), { recursive: true })
        await writeFile(join(ui.folder, path), bytes)
      },
      remove: path => rm(join(ui.folder, path), { recursive: true }),
    },
    revokeAccess: stop,
    cleanup: stop,
  }
}, { watchTimeout: 5000 })
