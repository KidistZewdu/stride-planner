import { defineConfig } from 'vite'
import { writeOfflineWorker } from './scripts/offline-build.mjs'

export default defineConfig({
  plugins: [{
    name: 'stride-offline-worker',
    apply: 'build',
    writeBundle({ dir }) {
      if (dir) writeOfflineWorker(dir)
    },
  }],
  esbuild: { jsx: 'automatic' },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': `http://127.0.0.1:${process.env.TRACKER_PORT || 4174}`,
    },
  },
})
