import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'

/**
 * Injects the Content-Security-Policy. Dev needs inline scripts for React Fast Refresh;
 * production builds get a strict policy.
 */
function cspPlugin(): Plugin {
  let isDev = false
  return {
    name: 'resona-csp',
    configResolved(config) {
      isDev = config.command === 'serve'
    },
    transformIndexHtml(html) {
      const scriptSrc = isDev ? "'self' 'unsafe-inline'" : "'self'"
      const policy = [
        "default-src 'self'",
        `script-src ${scriptSrc} 'wasm-unsafe-eval'`,
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: resona:",
        "media-src 'self' blob: resona:",
        "font-src 'self' data:",
        "connect-src 'self' resona: ws: http://localhost:*",
        "worker-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'none'"
      ].join('; ')
      return html.replace('%RESONA_CSP%', policy)
    }
  }
}

const shared = resolve(__dirname, 'src/shared')

export default defineConfig({
  main: {
    resolve: { alias: { '@shared': shared } },
    build: {
      // music-metadata (and its dependency tree) is ESM-only: bundle it into the CJS main bundle.
      externalizeDeps: { exclude: ['music-metadata'] },
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/main/index.ts') }
      }
    }
  },
  preload: {
    resolve: { alias: { '@shared': shared } },
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/preload/index.ts') }
      }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    resolve: {
      alias: {
        '@renderer': resolve(__dirname, 'src/renderer/src'),
        '@shared': shared
      }
    },
    plugins: [react(), cspPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
          mini: resolve(__dirname, 'src/renderer/mini.html')
        }
      }
    }
  }
})
