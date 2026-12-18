/**
 * yt-dlp integration: probing links, downloading audio, installing / updating the app-managed copy.
 * Never passes cookies, credentials, browser cookie extraction, geo-bypass or DRM circumvention flags.
 */
import type { ChildProcess } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { isMediaFile } from '@shared/formats'
import type { AudioFormat, AudioQuality, ToolStatus, UrlProbe } from '@shared/types'
import { findFfmpeg, findYtDlp, invalidateToolCache, killTree, managedYtDlpPath, runTool, toolStatus, type RunResult } from '../system/tools'
import {
  CanceledError,
  FFMPEG_MISSING,
  YTDLP_MISSING,
  buildYtDlpDownloadArgs,
  buildYtDlpProbeArgs,
  describeError,
  isPostDownloadProcessor,
  mapYtDlpError,
  mapYtDlpInfo,
  parseYtDlpLine,
  stripAnsi,
  ytDlpOutputTemplate,
  ytDlpUpdateHint
} from './helpers'
import { pathExists } from './fsutil'
import { cacheThumbnail, downloadToFile } from './http'
import type { JobContext } from './jobs'

const PROBE_TIMEOUT_MS = 45_000
const UPDATE_TIMEOUT_MS = 3 * 60_000
const OUTPUT_STEM = 'media'

function errCode(err: unknown): string {
  return typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : ''
}

const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Runs yt-dlp, killing it after `timeoutMs`. */
async function runWithTimeout(
  path: string,
  args: string[],
  timeoutMs: number,
  onStdoutLine?: (line: string) => void
): Promise<{ result: RunResult; timedOut: boolean }> {
  let child: ChildProcess | null = null
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    if (child) killTree(child)
  }, timeoutMs)
  try {
    const result = await runTool(path, args, {
      onStdoutLine,
      onSpawn: (c) => {
        child = c
      }
    })
    return { result, timedOut }
  } catch (err) {
    throw new Error(`yt-dlp could not be started (${(err as Error).message}). Reinstall it in Settings › Library.`)
  } finally {
    clearTimeout(timer)
  }
}

/** `yt-dlp -J --flat-playlist` → UrlProbe (kind 'media' or 'playlist'), thumbnail cached locally. */
export async function probeWithYtDlp(url: string): Promise<UrlProbe> {
  const yt = await findYtDlp()
  if (!yt) throw new Error(YTDLP_MISSING)
  let json = ''
  const { result, timedOut } = await runWithTimeout(yt.path, buildYtDlpProbeArgs(url), PROBE_TIMEOUT_MS, (line) => {
    const t = line.trim()
    if (t.startsWith('{') || t === 'null') json = t
  })
  if (timedOut) throw new Error('The site took too long to respond. Try again later.')
  if (!json.startsWith('{')) {
    if (result.code !== 0 || result.stderr.trim()) throw new Error(mapYtDlpError(result.stderr))
    throw new Error('No media was found at this link.')
  }
  let info: unknown
  try {
    info = JSON.parse(json)
  } catch {
    throw new Error('yt-dlp returned unreadable information for this link.')
  }
  const mapped = mapYtDlpInfo(info, url)
  if (mapped.hasDrm) throw new Error('This media is DRM-protected, so Resona can’t download it.')
  if (mapped.liveStatus === 'live') throw new Error('Live streams can’t be imported. Try again after the stream has ended.')
  if (mapped.liveStatus === 'upcoming') throw new Error('This stream or premiere hasn’t started yet.')
  if (mapped.probe.kind === 'playlist' && !mapped.probe.entries.length) throw new Error('This playlist is empty or its items can’t be listed.')
  mapped.probe.thumbnail = await cacheThumbnail(mapped.thumbnailUrl)
  return mapped.probe
}

export interface YtDlpDownload {
  /** The downloaded (and converted) media file inside the job's work folder. */
  file: string
  /** Thumbnail converted to JPEG by yt-dlp, if the site had one. */
  thumbnail: string | null
  /** title/track/artist/creator/uploader/channel/album as reported by yt-dlp. */
  info: Record<string, unknown>
}

/** Downloads `url` as audio into the job's work folder, reporting progress on the job. */
export async function downloadWithYtDlp(ctx: JobContext, url: string, format: AudioFormat, quality: AudioQuality): Promise<YtDlpDownload> {
  const yt = await findYtDlp()
  if (!yt) throw new Error(YTDLP_MISSING)
  const ff = await findFfmpeg()
  if (!ff) throw new Error(FFMPEG_MISSING)
  const work = await ctx.workDir()
  const args = buildYtDlpDownloadArgs({
    url,
    output: ytDlpOutputTemplate(work, OUTPUT_STEM),
    ffmpegLocation: dirname(ff.path),
    format,
    quality
  })
  const out = { file: null as string | null, info: {} as Record<string, unknown>, processing: false }
  const onLine = (line: string): void => {
    const ev = parseYtDlpLine(line)
    if (!ev) return
    switch (ev.type) {
      case 'progress':
        if (!out.processing) ctx.update({ status: 'downloading', progress: ev.progress ?? -1, speed: ev.speed, eta: ev.eta })
        break
      case 'postprocess':
        if (!out.processing && ev.status !== 'finished' && isPostDownloadProcessor(ev.name)) {
          out.processing = true
          ctx.update({ status: 'processing', progress: -1, speed: null, eta: null })
        }
        break
      case 'file':
        out.file = ev.path
        break
      case 'info':
        out.info = ev.info
        break
    }
  }
  ctx.throwIfCanceled()
  ctx.update({ status: 'downloading', progress: -1 })
  let result: RunResult
  try {
    result = await runTool(yt.path, args, { onStdoutLine: onLine, onStderrLine: onLine, onSpawn: (c) => ctx.track(c) })
  } catch (err) {
    throw new Error(`yt-dlp could not be started (${(err as Error).message}). Reinstall it in Settings › Library.`)
  }
  if (result.killed || ctx.canceled) throw new CanceledError()
  if (result.code !== 0) throw new Error(mapYtDlpError(result.stderr))

  const names = await fs.readdir(work)
  let file = out.file && (await pathExists(out.file)) ? out.file : null
  if (!file) {
    // Fall back to the largest non-auxiliary file yt-dlp left in the work folder.
    let best = -1
    for (const name of names) {
      if (/\.(jpe?g|png|webp|part|ytdl|json|temp|tmp)$/i.test(name)) continue
      const st = await fs.stat(join(work, name)).catch(() => null)
      if (st?.isFile() && st.size > best) {
        best = st.size
        file = join(work, name)
      }
    }
  }
  if (!file) throw new Error('Nothing was downloaded. Live streams and upcoming premieres can’t be imported.')
  const thumbName = names.find((n) => n.toLowerCase() === `${OUTPUT_STEM}.jpg`) ?? names.find((n) => /\.(jpe?g|png)$/i.test(n) && !isMediaFile(n))
  return { file, thumbnail: thumbName ? join(work, thumbName) : null, info: out.info }
}

/* ───────────────────────────── Install / update ───────────────────────────── */

/** Puts `tmp` in place of `target`, even if `target` is a running executable (it is moved aside). */
async function replaceFile(tmp: string, target: string): Promise<void> {
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await fs.rename(tmp, target)
      return
    } catch (err) {
      const code = errCode(err)
      if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') throw err
      // Windows can rename a running .exe but not replace it; antivirus scans can also hold the new file briefly.
      if (attempt === 1 && (await pathExists(target))) await fs.rename(target, `${target}.${Date.now()}.old`).catch(() => undefined)
      await delay(300)
    }
  }
  await fs.rename(tmp, target)
}

async function doInstall(): Promise<ToolStatus> {
  const windows = process.platform === 'win32'
  const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${windows ? 'yt-dlp.exe' : 'yt-dlp'}`
  const target = managedYtDlpPath()
  const dir = dirname(target)
  await fs.mkdir(dir, { recursive: true })
  const tmp = join(dir, `${basename(target)}.${Date.now()}.download`)
  try {
    await downloadToFile(url, tmp, { maxBytes: 300 * 1024 * 1024, rejectHtml: true, stallMs: 60_000 })
    const fh = await fs.open(tmp, 'r')
    let header: string
    let size: number
    try {
      const buf = Buffer.alloc(2)
      await fh.read(buf, 0, 2, 0)
      header = buf.toString('latin1')
      size = (await fh.stat()).size
    } finally {
      await fh.close()
    }
    if (size < 1024 * 1024) throw new Error('The downloaded file is too small to be yt-dlp.')
    const valid = windows ? header === 'MZ' : header === '#!' || header === 'PK'
    if (!valid) throw new Error('The downloaded file is not a valid yt-dlp program.')
    if (!windows) await fs.chmod(tmp, 0o755)
    await replaceFile(tmp, target)
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => undefined)
    throw new Error(`Couldn’t install yt-dlp. ${describeError(err)}`)
  }
  invalidateToolCache()
  return toolStatus()
}

let installing: Promise<ToolStatus> | null = null

/** Downloads the official yt-dlp release binary into the app's bin folder (one install at a time). */
export function installYtDlp(): Promise<ToolStatus> {
  if (!installing) {
    installing = doInstall().finally(() => {
      installing = null
    })
  }
  return installing
}

/** `yt-dlp -U` for the app-managed copy only. */
export async function updateYtDlp(): Promise<{ ok: boolean; output: string }> {
  const yt = await findYtDlp()
  if (!yt) return { ok: false, output: YTDLP_MISSING }
  if (yt.source !== 'managed') return { ok: false, output: ytDlpUpdateHint(yt.path, yt.source) }
  if (installing) return { ok: false, output: 'yt-dlp is being installed right now. Try again in a moment.' }
  let run: { result: RunResult; timedOut: boolean }
  try {
    run = await runWithTimeout(yt.path, ['-U'], UPDATE_TIMEOUT_MS)
  } catch (err) {
    return { ok: false, output: describeError(err) }
  } finally {
    invalidateToolCache()
  }
  if (run.timedOut) return { ok: false, output: 'The update took too long and was stopped. Check your internet connection.' }
  const output = stripAnsi(`${run.result.stdout}\n${run.result.stderr}`).trim().slice(-4000)
  const ok = run.result.code === 0
  return { ok, output: output || (ok ? 'yt-dlp is up to date.' : `yt-dlp exited with code ${run.result.code}.`) }
}

/** Removes leftovers of interrupted installs (`*.download`) and replaced executables (`*.old`). */
export async function cleanupManagedBin(): Promise<void> {
  try {
    const dir = dirname(managedYtDlpPath())
    const base = basename(managedYtDlpPath())
    for (const name of await fs.readdir(dir)) {
      if (name.startsWith(`${base}.`) && /\.\d+\.(download|old)$/.test(name)) await fs.rm(join(dir, name), { force: true }).catch(() => undefined)
    }
  } catch {
    /* bin folder missing: nothing to clean */
  }
}
