import { defineConfig } from 'vite'

const serverTarget = process.env.VITE_SERVER_URL || 'http://localhost:5000'
const wsTarget = serverTarget.replace(/^http/i, 'ws')

// https://vite.dev/config/
export default defineConfig({
  devtools: {
    // Remove this `apply` property to enable devtools for build as well
    apply: 'serve',
  },
  server: {
    host: true,
    proxy: {
      '/api': {
        target: serverTarget,
        changeOrigin: true,
      },
      '/ws': {
        target: wsTarget,
        ws: true,
        changeOrigin: true,
      },
    },
  },
})
