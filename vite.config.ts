import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { serviceWorkerPlugin } from './build/vite-plugin-service-worker.ts'
import { rustEnginePlugin } from './build/vite-plugin-rust-engine.ts'
import { splitWasmPlugin } from './build/vite-plugin-split-wasm.ts'

export default defineConfig({
  worker: {
    format: 'es',
    // The worker is built separately from the app, so it needs the plugin too.
    plugins: () => [splitWasmPlugin(), rustEnginePlugin()],
  },
  plugins: [
    splitWasmPlugin(),
    rustEnginePlugin(),
    serviceWorkerPlugin(),
    tanstackStart({ spa: { enabled: true } }),
    react(),
  ],
})
