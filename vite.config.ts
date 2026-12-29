import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { enginePlugin } from './build/vite-plugin-engine.ts'
import { backendPlugin } from './build/vite-plugin-backend.ts'
import { serviceWorkerPlugin } from './build/vite-plugin-service-worker.ts'

// `--mode ui` builds the web app that `wisch ui` carries: the same app on a local
// folder. It gets its own folder, so it never reaches the hosted website. The
// original hosted build keeps the WASM core and engine; the UI build talks to
// the native server and resolves neither WASM module.
export default defineConfig(({ mode }) => {
  if (mode === 'ui') process.env.WISCH_UI = '1'
  // The prerender step reloads this file in `production` mode, in this process.
  const ui = Boolean(process.env.WISCH_UI)
  return {
    build: ui ? { outDir: 'dist-ui' } : {},
    // Rebuilding the WASM or the app writes into these folders; watching them
    // only reloads the page in a loop while the build is running.
    server: { watch: { ignored: ['**/target/**', '**/dist/**', '**/dist-ui/**', '**/test-results/**'] } },
    worker: {
      format: 'es',
      // The worker is built separately from the app, so it needs the plugin too.
      plugins: () => [enginePlugin({ ui })],
    },
    plugins: [
      backendPlugin(ui),
      enginePlugin({ ui }),
      ...(ui ? [] : [serviceWorkerPlugin()]),
      tanstackStart({ spa: { enabled: true } }),
      react(),
    ],
  }
})
