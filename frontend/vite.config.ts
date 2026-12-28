import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vitest/config'

const THEME_INIT_FILE = fileURLToPath(new URL('./src/theme-init.js', import.meta.url))
const THEME_INIT_DEV_URL = '/theme-init.js'
const THEME_INIT_MARKER = '<!--theme-init-->'

/**
 * Injects the theme bootstrap into index.html at `<!--theme-init-->`.
 *
 * It has to be a classic (non-deferred) script in `<head>` so the saved theme is applied before the
 * first paint, and a separate file because the production CSP has no `'unsafe-inline'` in
 * `script-src`. Keeping it in `public/` made it the one asset without a content hash, and the API
 * serves everything outside `/assets` with `Cache-Control: no-cache`, so every single page load
 * blocked parsing on a revalidation round-trip for 700 bytes. Emitting it as
 * `/assets/theme-init-<hash>.js` makes it immutable: fetched once, and cache-busted when it changes.
 *
 * The tag is injected in the `post` phase so Vite's html plugin does not try to resolve the hashed
 * URL (the file is emitted by this plugin, not part of the module graph). In dev nothing is emitted
 * and the middleware below serves the source at /theme-init.js.
 */
function themeInit(): Plugin {
  let isBuild = false
  let fileName = ''
  return {
    name: 'storagemon:theme-init',
    config(_config, { command }) {
      isBuild = command === 'build'
    },
    buildStart() {
      if (!isBuild) return
      const source = readFileSync(THEME_INIT_FILE)
      fileName = `assets/theme-init-${createHash('sha256').update(source).digest('hex').slice(0, 8)}.js`
      this.emitFile({ type: 'asset', fileName, source })
    },
    configureServer(server) {
      server.middlewares.use(THEME_INIT_DEV_URL, (_req, res) => {
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8')
        res.setHeader('Cache-Control', 'no-cache')
        res.end(readFileSync(THEME_INIT_FILE))
      })
    },
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const src = isBuild ? `/${fileName}` : THEME_INIT_DEV_URL
        return html.replace(THEME_INIT_MARKER, `<script src="${src}"></script>`)
      },
    },
  }
}

// Dev: `npm run dev` proxies /api to the local FastAPI (uvicorn on 127.0.0.1:7410).
// Build output goes to frontend/dist; FastAPI serves it in production (spec §5.3).
export default defineConfig({
  plugins: [react(), tailwindcss(), themeInit()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://127.0.0.1:7410', changeOrigin: false },
    },
  },
  preview: {
    proxy: {
      '/api': { target: 'http://127.0.0.1:7410', changeOrigin: false },
    },
  },
  // MapLibre v6 loads its worker as an ES module (see components/map/maplibre.ts).
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    env: { TZ: 'Europe/Oslo' },
  },
})
