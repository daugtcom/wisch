import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { enginePlugin } from './build/vite-plugin-engine.ts'
import { serviceWorkerPlugin } from './build/vite-plugin-service-worker.ts'

// `--mode ui` builds the web app that `wisch ui` carries: the same app on a local
// folder. It gets its own folder, so it never reaches the hosted website.
export default defineConfig(({ mode }) => {
  // The prerender step reloads this file in `production` mode, in this process.
  if (mode === 'ui') process.env.WISCH_UI = '1'
  return {
    build: process.env.WISCH_UI ? { outDir: 'dist-ui' } : {},
    worker: {
      format: 'es',
      // The worker is built separately from the app, so it needs the plugin too.
      plugins: () => [enginePlugin()],
    },
    plugins: [
      enginePlugin(),
      ...(process.env.WISCH_UI ? [] : [serviceWorkerPlugin()]),
      tanstackStart({ spa: { enabled: true } }),
      react(),
    ],
  }
})
