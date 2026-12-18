/**
 * `resona://` — a privileged, standard scheme that serves:
 *   resona://app/...                → the renderer bundle (production)
 *   resona://media/<trackId>        → audio/video files with HTTP range support (seeking)
 *   resona://art/<id>/<sm|lg>       → cached artwork
 *   resona://playlist-art/<id>      → playlist artwork stored in the database
 *   resona://temp/<file>            → temporary files (import previews)
 * Media responses carry CORS headers so Web Audio can process them.
 */
import { protocol } from 'electron'
import { createReadStream, promises as fs } from 'node:fs'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { MIME_BY_EXTENSION, extensionOf } from '@shared/formats'
import { trackPath } from './library/repo'
import { artworkFile } from './library/artwork'
import { playlistArtwork } from './playlists/playlists'
import { paths } from './paths'

export const SCHEME = 'resona'

export function registerSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, codeCache: true }
    }
  ])
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' }

const STATIC_MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.map': 'application/json'
}

function notFound(): Response {
  return new Response('Not found', { status: 404, headers: CORS })
}

/** Resolve `rel` inside `root`, refusing anything that escapes it. */
function safeJoin(root: string, rel: string): string | null {
  const target = normalize(join(root, rel))
  const r = resolve(root)
  return target === r || target.startsWith(r + sep) ? target : null
}

async function serveFile(file: string, request: Request, mime: string, extraHeaders: Record<string, string> = {}): Promise<Response> {
  let size: number
  try {
    const st = await fs.stat(file)
    if (!st.isFile()) return notFound()
    size = st.size
  } catch {
    return notFound()
  }
  const range = request.headers.get('Range')
  const base = { 'Content-Type': mime, 'Accept-Ranges': 'bytes', ...CORS, ...extraHeaders }
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range)
    if (m) {
      let start = m[1] ? Number(m[1]) : NaN
      let end = m[2] ? Number(m[2]) : size - 1
      if (Number.isNaN(start)) {
        // suffix range: last N bytes
        start = Math.max(0, size - end)
        end = size - 1
      }
      end = Math.min(end, size - 1)
      if (start >= size || start > end) {
        return new Response(null, { status: 416, headers: { ...base, 'Content-Range': `bytes */${size}` } })
      }
      const stream = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream
      return new Response(stream, {
        status: 206,
        headers: { ...base, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}` }
      })
    }
  }
  const stream = Readable.toWeb(createReadStream(file)) as ReadableStream
  return new Response(stream, { status: 200, headers: { ...base, 'Content-Length': String(size) } })
}

export function installProtocol(rendererRoot: string): void {
  protocol.handle(SCHEME, async (request) => {
    let url: URL
    try {
      url = new URL(request.url)
    } catch {
      return notFound()
    }
    const host = url.hostname
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    try {
      switch (host) {
        case 'app': {
          const rel = parts.length ? parts.join('/') : 'index.html'
          const file = safeJoin(rendererRoot, rel)
          if (!file) return notFound()
          return serveFile(file, request, STATIC_MIME[extname(file).toLowerCase()] ?? 'application/octet-stream')
        }
        case 'media': {
          const id = Number(parts[0])
          if (!Number.isInteger(id)) return notFound()
          const p = trackPath(id)
          if (!p) return notFound()
          return serveFile(p, request, MIME_BY_EXTENSION[extensionOf(p)] ?? 'application/octet-stream', {
            'Cache-Control': 'no-store'
          })
        }
        case 'art': {
          const id = parts[0] ?? ''
          if (!/^[a-f0-9]{8,64}$/.test(id)) return notFound()
          const size = parts[1] === 'sm' ? 'sm' : 'lg'
          return serveFile(artworkFile(id, size), request, 'image/jpeg', { 'Cache-Control': 'max-age=31536000, immutable' })
        }
        case 'playlist-art': {
          const id = Number(parts[0])
          const blob = Number.isInteger(id) ? playlistArtwork(id) : null
          if (!blob) return notFound()
          return new Response(new Uint8Array(blob), { status: 200, headers: { 'Content-Type': 'image/jpeg', ...CORS } })
        }
        case 'temp': {
          const file = safeJoin(paths().temp, parts.join('/'))
          if (!file) return notFound()
          return serveFile(file, request, MIME_BY_EXTENSION[extensionOf(file)] ?? 'application/octet-stream')
        }
        default:
          return notFound()
      }
    } catch (err) {
      console.error('[protocol]', request.url, err)
      return new Response('Error', { status: 500, headers: CORS })
    }
  })
}
