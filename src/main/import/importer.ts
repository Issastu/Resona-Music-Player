/**
 * Import & download backend: `import.*` IPC methods.
 *
 *  - URL imports: direct media links are streamed with Electron's net stack (optionally transcoded with
 *    ffmpeg); everything else goes through yt-dlp. Work happens in a per-job temp folder
 *    (`<temp>/import-<jobId>`), so partial files (*.part, *.ytdl, intermediate transcodes) never touch the
 *    music folder and are removed by deleting that folder when the job ends or is canceled. The finished
 *    file is then moved into the destination as "<Artist> - <Title>.<ext>", never overwriting anything.
 *  - Local imports: files/folders are referenced in place, copied or moved into the music folder; audio
 *    can be extracted from videos.
 */
import { app } from 'electron'
import { promises as fs } from 'node:fs'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { MEDIA_EXTENSIONS, MIME_BY_EXTENSION, isMediaFile, isVideoExtension } from '@shared/formats'
import type { AudioFormat, AudioQuality, DownloadRequest, LocalImportRequest, UrlProbe } from '@shared/types'
import { broadcast, handle } from '../ipc'
import { settings } from '../settings'
import { toolStatus } from '../system/tools'
import { addOrUpdateFile } from '../library/scanner'
import { tracksByIds } from '../library/repo'
import { analysisQueue } from '../audio/analysis'
import { appendToPlaylist } from '../playlists/playlists'
import {
  CanceledError,
  MAX_DIRECT_BYTES,
  buildStem,
  describeError,
  extFromMime,
  extensionsForFormat,
  filenameFromContentDisposition,
  filesLabel,
  formatEta,
  formatSpeed,
  httpStatusMessage,
  mediaExtFromUrl,
  numberedFileName,
  parseHttpUrl,
  sanitizeFileName,
  splitFileName,
  summarizeFailures,
  titleFromFileName,
  titleFromUrl
} from './helpers'
import { expandMediaPaths, isInside, placeFile } from './fsutil'
import { downloadToFile, sniffUrl } from './http'
import { cancelAllJobs, cancelJob, clearFinishedJobs, enqueueJob, listJobs, type JobContext, type JobResult } from './jobs'
import { convertAudio } from './transcode'
import { cleanupManagedBin, downloadWithYtDlp, installYtDlp, probeWithYtDlp, updateYtDlp } from './ytdlp'

/* ───────────────────────────── Request validation ───────────────────────────── */

const FORMATS: readonly AudioFormat[] = ['original', 'mp3', 'm4a', 'opus', 'ogg', 'flac', 'wav']
const QUALITIES: readonly AudioQuality[] = ['best', '320', '256', '192', '128']

function checkFormat(v: unknown): AudioFormat {
  if (FORMATS.includes(v as AudioFormat)) return v as AudioFormat
  throw new Error('Unknown audio format.')
}

function checkQuality(v: unknown): AudioQuality {
  return QUALITIES.includes(v as AudioQuality) ? (v as AudioQuality) : 'best'
}

function checkPlaylistId(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null
}

function text(v: unknown, max = 500): string {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}

/** The request's folder, or the music folder from Settings when empty. Must be absolute. */
function destinationFolder(v: unknown): string {
  const folder = text(v, 1000) || settings().general.musicFolder
  if (!folder || !isAbsolute(folder)) throw new Error('Choose a destination folder first.')
  return resolve(folder)
}

async function ensureFolder(folder: string): Promise<void> {
  try {
    await fs.mkdir(folder, { recursive: true })
  } catch (err) {
    throw new Error(`Couldn’t create the folder ${folder}: ${describeError(err)}`)
  }
}

/* ───────────────────────────── After import ───────────────────────────── */

/** Tells the renderer about new/updated tracks and queues loudness analysis. */
function publish(ids: number[]): void {
  if (!ids.length) return
  broadcast('library.changed', { upserted: tracksByIds(ids), removed: [] })
  if (settings().library.analyzeLoudness) analysisQueue.enqueue(ids, false)
}

/** Appends to a playlist; returns a warning instead of failing the import. */
function addToPlaylist(playlistId: number | null, ids: number[]): string | null {
  if (playlistId === null || !ids.length) return null
  try {
    appendToPlaylist(playlistId, ids)
    return null
  } catch (err) {
    return `Imported, but not added to the playlist: ${describeError(err)}`
  }
}

/* ───────────────────────────── URL probing ───────────────────────────── */

async function probeUrl(raw: unknown): Promise<UrlProbe> {
  const href = parseHttpUrl(raw).href
  const sniff = await sniffUrl(href)
  const ok = sniff.status >= 200 && sniff.status < 300
  const urlExt = mediaExtFromUrl(href, MEDIA_EXTENSIONS)
  const ext = urlExt ?? mediaExtFromUrl(sniff.finalUrl, MEDIA_EXTENSIONS)
  if (ok && (sniff.mime || (ext && !sniff.html))) {
    const headerName = filenameFromContentDisposition(sniff.disposition)
    const title = (headerName && titleFromFileName(headerName)) || titleFromUrl(urlExt ? href : sniff.finalUrl)
    return {
      url: href,
      kind: 'direct',
      title,
      artist: '',
      album: '',
      durationMs: null,
      thumbnail: null,
      extractor: null,
      entries: [],
      directMime: sniff.mime ?? (ext ? (MIME_BY_EXTENSION[ext] ?? null) : null)
    }
  }
  // A link to a media file that the server refuses: yt-dlp won't do better, say why now.
  if (ext && !ok) throw new Error(sniff.error ?? httpStatusMessage(sniff.status))
  return probeWithYtDlp(href)
}

/* ───────────────────────────── URL downloads ───────────────────────────── */

interface UrlJob {
  url: string
  kind: 'direct' | 'media'
  title: string
  artist: string
  album: string
  format: AudioFormat
  quality: AudioQuality
  folder: string
  playlistId: number | null
}

/** Speed / ETA strings from byte counts, smoothed and refreshed at most twice a second. */
function speedMeter(): (received: number, total: number | null) => { speed: string | null; eta: string | null } {
  let lastTime = Date.now()
  let lastBytes = 0
  let rate = 0
  let speed: string | null = null
  let eta: string | null = null
  return (received, total) => {
    const now = Date.now()
    const dt = now - lastTime
    if (dt >= 500) {
      const instant = ((received - lastBytes) * 1000) / dt
      rate = rate ? rate * 0.7 + instant * 0.3 : instant
      lastTime = now
      lastBytes = received
      speed = formatSpeed(rate)
      eta = total && rate > 0 ? formatEta((total - received) / rate) : null
    }
    return { speed, eta }
  }
}

/** Moves the finished file from the work folder into the destination and adds it to the library. */
async function importDownloaded(ctx: JobContext, job: UrlJob, file: string, stem: string, artworkFile: string | null): Promise<JobResult> {
  ctx.throwIfCanceled()
  ctx.update({ status: 'importing', progress: -1, speed: null, eta: null })
  await ensureFolder(job.folder) // it may have been removed while downloading
  const { ext } = splitFileName(basename(file))
  const finalPath = await placeFile(file, job.folder, (n) => numberedFileName(stem, ext, n), { keepSource: false })
  const overrides: { title?: string; artist?: string; album?: string } = {}
  if (job.title) overrides.title = job.title
  if (job.artist) overrides.artist = job.artist
  if (job.album) overrides.album = job.album
  const res = await addOrUpdateFile(finalPath, {
    explicit: true,
    sourceUrl: job.url,
    artworkFile,
    ...(Object.keys(overrides).length ? { overrides } : {})
  })
  if (!res) throw new Error(`Saved as ${finalPath}, but the file could not be read.`)
  ctx.update({ trackIds: [res.id] })
  publish([res.id])
  return { message: addToPlaylist(job.playlistId, [res.id]) }
}

/** "youtube.com/watch?v=…" — a readable label for a page link before its title is known. */
function urlLabel(url: string): string {
  const u = new URL(url)
  const s = `${u.hostname.replace(/^www\./, '')}${u.pathname === '/' ? '' : u.pathname}${u.search}`
  return s.length > 80 ? `${s.slice(0, 79)}…` : s
}

function infoText(info: Record<string, unknown>, ...keys: string[]): string {
  for (const k of keys) {
    const v = info[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return ''
}

async function runMediaDownload(ctx: JobContext, job: UrlJob): Promise<JobResult> {
  await ensureFolder(job.folder)
  const dl = await downloadWithYtDlp(ctx, job.url, job.format, job.quality)
  let file = dl.file
  if (!isMediaFile(file)) {
    // yt-dlp kept a container Resona can't play (e.g. .mka): convert it.
    ctx.update({ status: 'processing', progress: 0, speed: null, eta: null })
    file = await convertAudio(ctx, file, join(await ctx.workDir(), 'converted'), job.format, job.quality, (p) => ctx.update({ progress: p }))
  }
  const title = job.title || infoText(dl.info, 'track', 'title')
  const artist = job.artist || infoText(dl.info, 'artist', 'creator', 'uploader', 'channel')
  if (!job.title && title) ctx.update({ label: artist ? `${artist} – ${title}` : title })
  return importDownloaded(ctx, job, file, buildStem(artist, title, titleFromUrl(job.url)), dl.thumbnail)
}

async function runDirectDownload(ctx: JobContext, job: UrlJob): Promise<JobResult> {
  await ensureFolder(job.folder)
  const work = await ctx.workDir()
  const part = join(work, 'download.part')
  const meter = speedMeter()
  ctx.update({ status: 'downloading', progress: -1 })
  const dl = await downloadToFile(job.url, part, {
    signal: ctx.signal,
    maxBytes: MAX_DIRECT_BYTES,
    rejectHtml: true,
    onProgress: (received, total) => ctx.update({ progress: total ? received / total : -1, ...meter(received, total) })
  })
  ctx.throwIfCanceled()
  const headerName = filenameFromContentDisposition(dl.disposition)
  const headerExt = headerName ? splitFileName(headerName).ext : ''
  const ext =
    mediaExtFromUrl(job.url, MEDIA_EXTENSIONS) ??
    (MEDIA_EXTENSIONS.includes(headerExt) ? headerExt : null) ??
    mediaExtFromUrl(dl.finalUrl, MEDIA_EXTENSIONS) ??
    extFromMime(dl.contentType)
  const downloaded = join(work, `media.${ext ?? 'bin'}`)
  await fs.rename(part, downloaded)
  let file = downloaded
  const needsTranscode =
    ext === null || !MEDIA_EXTENSIONS.includes(ext) || (job.format !== 'original' && !extensionsForFormat(job.format).includes(ext))
  if (needsTranscode) {
    ctx.update({ status: 'processing', progress: 0, speed: null, eta: null })
    file = await convertAudio(ctx, downloaded, join(work, 'converted'), job.format, job.quality, (p) => ctx.update({ progress: p }))
    await fs.rm(downloaded, { force: true }).catch(() => undefined)
  }
  const title = job.title || (headerName ? titleFromFileName(headerName) : '') || titleFromUrl(job.url)
  return importDownloaded(ctx, job, file, buildStem(job.artist, title), null)
}

function startDownload(req: DownloadRequest): string {
  if (!req || typeof req !== 'object') throw new Error('Invalid download request.')
  const url = parseHttpUrl(req.url).href
  if (req.kind !== 'direct' && req.kind !== 'media') throw new Error('Invalid download request.')
  const job: UrlJob = {
    url,
    kind: req.kind,
    title: text(req.title),
    artist: text(req.artist),
    album: text(req.album),
    format: checkFormat(req.format),
    quality: checkQuality(req.quality),
    folder: destinationFolder(req.folder),
    playlistId: checkPlaylistId(req.playlistId)
  }
  const label = job.title ? (job.artist ? `${job.artist} – ${job.title}` : job.title) : job.kind === 'direct' ? titleFromUrl(url) : urlLabel(url)
  return enqueueJob({ kind: 'url', label, source: url }, (ctx) => (job.kind === 'direct' ? runDirectDownload(ctx, job) : runMediaDownload(ctx, job)))
}

/* ───────────────────────────── Local imports ───────────────────────────── */

interface LocalJob {
  paths: string[]
  mode: 'reference' | 'copy' | 'move'
  extractAudio: boolean
  format: AudioFormat
  quality: AudioQuality
  /** '' when nothing is written (reference mode without audio extraction). */
  folder: string
  playlistId: number | null
}

/** Puts one local file where it belongs and returns the path to import. */
async function placeLocal(ctx: JobContext, job: LocalJob, file: string, index: number, onProgress: (fraction: number) => void): Promise<string> {
  if (job.extractAudio && isVideoExtension(file)) {
    const work = await ctx.workDir()
    const out = await convertAudio(ctx, file, join(work, `extract-${index}`), job.format, job.quality, onProgress)
    const stem = sanitizeFileName(splitFileName(basename(file)).stem)
    const { ext } = splitFileName(basename(out))
    return placeFile(out, job.folder, (n) => numberedFileName(stem, ext, n), { keepSource: false })
  }
  // Already inside the destination folder: copying/moving would only create a duplicate.
  if (job.mode === 'reference' || isInside(file, job.folder)) return file
  const { stem, ext } = splitFileName(basename(file))
  return placeFile(file, job.folder, (n) => numberedFileName(stem, ext, n), { keepSource: job.mode === 'copy', signal: ctx.signal })
}

async function runLocalImport(ctx: JobContext, job: LocalJob): Promise<JobResult> {
  ctx.update({ status: 'processing', progress: -1 })
  const { files, skipped } = await expandMediaPaths(job.paths, isMediaFile, ctx.signal).catch((err) => {
    if (ctx.canceled) throw new CanceledError()
    throw err
  })
  ctx.throwIfCanceled()
  const failures = skipped.map((s) => ({ name: basename(s.path), reason: s.reason }))
  if (!files.length) throw new Error(summarizeFailures(failures) ?? 'No playable audio or video files were found.')
  if (job.folder) await ensureFolder(job.folder)
  ctx.update({ label: files.length === 1 ? basename(files[0]) : filesLabel(files.length), status: 'importing', progress: 0 })

  const ids: number[] = []
  const seen = new Set<number>()
  let pending: number[] = []
  let lastFlush = Date.now()
  const flush = (): void => {
    publish(pending)
    pending = []
    lastFlush = Date.now()
  }
  let canceled = false
  try {
    for (let i = 0; i < files.length; i++) {
      ctx.throwIfCanceled()
      const file = files[i]
      try {
        const target = await placeLocal(ctx, job, file, i, (p) => ctx.update({ progress: (i + p) / files.length }))
        const res = await addOrUpdateFile(target, { explicit: true })
        if (!res) failures.push({ name: basename(file), reason: 'it could not be read' })
        else if (!seen.has(res.id)) {
          seen.add(res.id)
          ids.push(res.id)
          pending.push(res.id)
        }
      } catch (err) {
        if (err instanceof CanceledError || ctx.canceled) throw new CanceledError()
        failures.push({ name: basename(file), reason: describeError(err) })
      }
      ctx.update({ progress: (i + 1) / files.length })
      if (pending.length >= 25 || (pending.length && Date.now() - lastFlush > 1000)) flush()
    }
  } catch (err) {
    if (!(err instanceof CanceledError)) throw err
    canceled = true
  }
  flush()
  ctx.update({ trackIds: ids })
  // Files imported before a cancel stay in the library, so they also go to the requested playlist.
  const playlistWarning = addToPlaylist(job.playlistId, ids)
  if (canceled) throw new CanceledError()
  const summary = summarizeFailures(failures)
  if (!ids.length) throw new Error(summary ?? 'Nothing could be imported.')
  return { message: [summary, playlistWarning].filter(Boolean).join(' ') || null }
}

function startLocalImport(req: LocalImportRequest): string {
  if (!req || typeof req !== 'object') throw new Error('Invalid import request.')
  const paths = Array.isArray(req.paths) ? req.paths.filter((p): p is string => typeof p === 'string' && p.trim() !== '').map((p) => resolve(p)) : []
  if (!paths.length) throw new Error('Choose files or folders to import.')
  const mode = req.mode === 'copy' || req.mode === 'move' ? req.mode : 'reference'
  const extractAudio = req.extractAudio === true
  const job: LocalJob = {
    paths,
    mode,
    extractAudio,
    format: checkFormat(req.format),
    quality: checkQuality(req.quality),
    folder: mode !== 'reference' || extractAudio ? destinationFolder(req.folder) : '',
    playlistId: checkPlaylistId(req.playlistId)
  }
  const label = paths.length === 1 ? basename(paths[0]) : `${paths.length} items`
  const source = paths.length === 1 ? paths[0] : `${paths[0]} (+${paths.length - 1} more)`
  return enqueueJob({ kind: 'local', label, source }, (ctx) => runLocalImport(ctx, job))
}

/* ───────────────────────────── IPC ───────────────────────────── */

export function registerImportIpc(): void {
  handle('import.tools', () => toolStatus())
  handle('import.installYtDlp', () => installYtDlp())
  handle('import.updateYtDlp', () => updateYtDlp())
  handle('import.probeUrl', (url) => probeUrl(url))
  handle('import.download', (req) => startDownload(req))
  handle('import.local', (req) => startLocalImport(req))
  handle('import.cancel', (jobId) => cancelJob(String(jobId)))
  handle('import.jobs', () => listJobs())
  handle('import.clearFinished', () => clearFinishedJobs())

  // yt-dlp / ffmpeg children are not killed with the app on Windows.
  app.on('will-quit', () => cancelAllJobs())
  void cleanupManagedBin()
}
