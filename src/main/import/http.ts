/**
 * HTTP side of the importer, all through Electron's `net.fetch` (system proxy / certificates apply):
 * content-type sniffing for direct links, streamed downloads with progress, cached probe thumbnails.
 */
import { net } from 'electron'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { paths } from '../paths'
import { MAX_THUMBNAIL_BYTES, CanceledError, describeNetError, httpStatusMessage, mediaMimeType } from './helpers'

export interface SniffResult {
  /** HTTP status, 0 when the request failed before a response. */
  status: number
  contentType: string | null
  /** Media MIME type (audio/*, video/*, application/ogg) or null. */
  mime: string | null
  html: boolean
  disposition: string | null
  finalUrl: string
  error: string | null
}

async function attempt(url: string, init: { method: string; headers?: Record<string, string> }): Promise<SniffResult> {
  try {
    const res = await net.fetch(url, { ...init, redirect: 'follow', signal: AbortSignal.timeout(12_000) })
    void res.body?.cancel().catch(() => undefined)
    const ct = res.headers.get('content-type')
    const ok = res.status >= 200 && res.status < 300
    return {
      status: res.status,
      contentType: ct,
      mime: ok ? mediaMimeType(ct) : null,
      html: /^\s*(text\/html|application\/xhtml)/i.test(ct ?? ''),
      disposition: res.headers.get('content-disposition'),
      finalUrl: res.url || url,
      error: null
    }
  } catch (err) {
    return { status: 0, contentType: null, mime: null, html: false, disposition: null, finalUrl: url, error: describeNetError(String((err as Error)?.message ?? err)) }
  }
}

/** HEAD, falling back to a one-byte ranged GET when HEAD is refused or inconclusive. */
export async function sniffUrl(url: string): Promise<SniffResult> {
  const head = await attempt(url, { method: 'HEAD' })
  const headOk = head.status >= 200 && head.status < 300
  if (headOk && head.contentType && !/octet-stream|binary\//i.test(head.contentType)) return head
  const get = await attempt(url, { method: 'GET', headers: { Range: 'bytes=0-0' } })
  if (get.status >= 200 && get.status < 300) return get
  if (headOk) return head
  return get.status ? get : head.status ? head : get
}

export interface DownloadOptions {
  signal?: AbortSignal
  maxBytes: number
  /** Fail if the server answers with an HTML page instead of a file. */
  rejectHtml?: boolean
  /** Abort when no data arrives for this long. */
  stallMs?: number
  onProgress?: (received: number, total: number | null) => void
}

export interface DownloadResult {
  bytes: number
  contentType: string | null
  disposition: string | null
  finalUrl: string
}

/** Streams `url` into `dest` (created exclusively). Removes `dest` on any failure. */
export async function downloadToFile(url: string, dest: string, opts: DownloadOptions): Promise<DownloadResult> {
  const ctrl = new AbortController()
  const onAbort = (): void => ctrl.abort()
  opts.signal?.addEventListener('abort', onAbort, { once: true })
  const stallMs = opts.stallMs ?? 60_000
  let stalled = false
  let stallTimer: NodeJS.Timeout | null = null
  const arm = (): void => {
    if (stallTimer) clearTimeout(stallTimer)
    stallTimer = setTimeout(() => {
      stalled = true
      ctrl.abort()
    }, stallMs)
  }
  const tooLarge = `This file is larger than ${Math.round(opts.maxBytes / 1024 ** 3)} GB.`
  let created = false
  try {
    opts.signal?.throwIfAborted()
    arm()
    const res = await net.fetch(url, { redirect: 'follow', signal: ctrl.signal })
    if (!res.ok) throw new Error(httpStatusMessage(res.status))
    const contentType = res.headers.get('content-type')
    if (opts.rejectHtml && /^\s*(text\/html|application\/xhtml)/i.test(contentType ?? '')) {
      throw new Error('This link leads to a web page, not to a media file.')
    }
    const total = Number(res.headers.get('content-length')) || null
    if (total && total > opts.maxBytes) throw new Error(tooLarge)
    if (!res.body) throw new Error('The server sent an empty response.')
    const fh = await fs.open(dest, 'wx')
    created = true
    let received = 0
    try {
      const reader = res.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        arm()
        received += value.byteLength
        if (received > opts.maxBytes) throw new Error(tooLarge)
        await fh.write(value)
        opts.onProgress?.(received, total)
      }
    } finally {
      await fh.close()
    }
    if (total && received < total) throw new Error('The download was interrupted. Try again.')
    if (received === 0) throw new Error('The server sent an empty file.')
    return { bytes: received, contentType, disposition: res.headers.get('content-disposition'), finalUrl: res.url || url }
  } catch (err) {
    if (created) await fs.rm(dest, { force: true }).catch(() => undefined)
    if (opts.signal?.aborted) throw new CanceledError()
    if (stalled) throw new Error('The download stalled — no data was received for a minute.')
    const message = String((err as Error)?.message ?? err)
    // Our own messages pass through; network-layer errors get a friendly sentence.
    if (/net::|\bERR_[A-Z_]+|fetch failed|Failed to fetch/i.test(message) || (err as Error)?.name === 'TypeError') {
      throw new Error(describeNetError(message))
    }
    throw err
  } finally {
    if (stallTimer) clearTimeout(stallTimer)
    opts.signal?.removeEventListener('abort', onAbort)
    ctrl.abort() // release the connection if we bailed out mid-stream
  }
}

function looksLikeImage(b: Uint8Array): boolean {
  if (b.length < 12) return false
  const jpeg = b[0] === 0xff && b[1] === 0xd8
  const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
  const gif = b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46
  const webp = b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  return jpeg || png || gif || webp
}

/**
 * Downloads a probe thumbnail (https only, ≤ 5 MB, 15 s) into the temp folder and returns its
 * `resona://temp/…` URL, or null. Never returns a remote URL.
 */
export async function cacheThumbnail(url: string | null): Promise<string | null> {
  if (!url || !url.startsWith('https://')) return null
  const name = `thumb-${createHash('sha1').update(url).digest('hex').slice(0, 16)}.jpg`
  const file = join(paths().temp, name)
  const ref = `resona://temp/${name}`
  try {
    await fs.access(file)
    return ref
  } catch {
    /* not cached yet */
  }
  try {
    const res = await net.fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15_000) })
    if (!res.ok || !res.body) return null
    const ct = res.headers.get('content-type')
    if (ct && !/^image\//i.test(ct) && !/octet-stream/i.test(ct)) return null
    const declared = Number(res.headers.get('content-length')) || 0
    if (declared > MAX_THUMBNAIL_BYTES) {
      void res.body.cancel().catch(() => undefined)
      return null
    }
    const chunks: Uint8Array[] = []
    let size = 0
    const reader = res.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_THUMBNAIL_BYTES) {
        void reader.cancel().catch(() => undefined)
        return null
      }
      chunks.push(value)
    }
    const data = Buffer.concat(chunks)
    if (!looksLikeImage(data)) return null
    const tmp = `${file}.${process.pid}.tmp`
    await fs.writeFile(tmp, data)
    await fs.rename(tmp, file).catch(async (err) => {
      await fs.rm(tmp, { force: true }).catch(() => undefined)
      throw err
    })
    return ref
  } catch {
    return null
  }
}
