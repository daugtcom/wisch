import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'

export default defineConfig({
  worker: { format: 'es' },
  plugins: [
    tanstackStart({ spa: { enabled: true } }),
    react(),
  ],
})
