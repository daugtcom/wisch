import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { enginePlugin } from './build/vite-plugin-engine.ts'
import { serviceWorkerPlugin } from './build/vite-plugin-service-worker.ts'

export default defineConfig({
  worker: {
    format: 'es',
    // The worker is built separately from the app, so it needs the plugin too.
    plugins: () => [enginePlugin()],
  },
  plugins: [
    enginePlugin(),
    serviceWorkerPlugin(),
    tanstackStart({ spa: { enabled: true } }),
    react(),
  ],
})
