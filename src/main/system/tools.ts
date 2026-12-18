import { app } from 'electron'
import { spawn, execFile, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { constants as osConstants, setPriority } from 'node:os'
import type { ToolStatus } from '@shared/types'
import { settings } from '../settings'
import { paths } from '../paths'

const exe = (name: string): string => (process.platform === 'win32' ? `${name}.exe` : name)

function which(name: string): Promise<string | null> {
  return new Promise((resolve) => {
    const cmd = process.platform === 'win32' ? 'where.exe' : 'which'
    execFile(cmd, [name], { windowsHide: true, timeout: 5000 }, (err, stdout) => {
      if (err) return resolve(null)
      const first = stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean)
      resolve(first && existsSync(first) ? first : null)
    })
  })
}

function bundledFfmpeg(): string | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    let p = require('ffmpeg-static') as string | null
    if (!p) return null
    if (app.isPackaged) p = p.replace('app.asar', 'app.asar.unpacked')
    return existsSync(p) ? p : null
  } catch {
    return null
  }
}

export function managedYtDlpPath(): string {
  return join(paths().bin, exe('yt-dlp'))
}

let ffmpegCache: { path: string; source: 'custom' | 'bundled' | 'system' } | null | undefined
let ytdlpCache: { path: string; source: 'custom' | 'managed' | 'system' } | null | undefined

export function invalidateToolCache(): void {
  ffmpegCache = undefined
  ytdlpCache = undefined
  versionCache.clear()
}

export async function findFfmpeg(): Promise<{ path: string; source: 'custom' | 'bundled' | 'system' } | null> {
  if (ffmpegCache !== undefined) return ffmpegCache
  const custom = settings().library.ffmpegPath
  if (custom && existsSync(custom)) return (ffmpegCache = { path: custom, source: 'custom' })
  const bundled = bundledFfmpeg()
  if (bundled) return (ffmpegCache = { path: bundled, source: 'bundled' })
  const system = await which('ffmpeg')
  return (ffmpegCache = system ? { path: system, source: 'system' } : null)
}

export async function findYtDlp(): Promise<{ path: string; source: 'custom' | 'managed' | 'system' } | null> {
  if (ytdlpCache !== undefined) return ytdlpCache
  const custom = settings().library.ytdlpPath
  if (custom && existsSync(custom)) return (ytdlpCache = { path: custom, source: 'custom' })
  const managed = managedYtDlpPath()
  if (existsSync(managed)) return (ytdlpCache = { path: managed, source: 'managed' })
  const system = await which('yt-dlp')
  return (ytdlpCache = system ? { path: system, source: 'system' } : null)
}

const versionCache = new Map<string, string | null>()

function readVersion(path: string, args: string[], parse: (out: string) => string | null): Promise<string | null> {
  const key = `${path}|${args.join(' ')}`
  if (versionCache.has(key)) return Promise.resolve(versionCache.get(key) ?? null)
  return new Promise((resolve) => {
    execFile(path, args, { windowsHide: true, timeout: 15000 }, (err, stdout) => {
      const v = err ? null : parse(stdout)
      versionCache.set(key, v)
      resolve(v)
    })
  })
}

export async function toolStatus(): Promise<ToolStatus> {
  const [ff, yt] = await Promise.all([findFfmpeg(), findYtDlp()])
  const [ffv, ytv] = await Promise.all([
    ff ? readVersion(ff.path, ['-hide_banner', '-version'], (o) => /ffmpeg version (\S+)/.exec(o)?.[1] ?? null) : null,
    yt ? readVersion(yt.path, ['--version'], (o) => o.trim().split(/\r?\n/)[0] || null) : null
  ])
  return {
    ffmpeg: { available: Boolean(ff), path: ff?.path ?? null, version: ffv, source: ff?.source ?? null },
    ytdlp: { available: Boolean(yt), path: yt?.path ?? null, version: ytv, source: yt?.source ?? null }
  }
}

export interface RunOptions {
  onStdoutLine?: (line: string) => void
  onStderrLine?: (line: string) => void
  lowPriority?: boolean
  onSpawn?: (child: ChildProcess) => void
}

export interface RunResult {
  code: number | null
  stdout: string
  stderr: string
  killed: boolean
}

function lineSplitter(cb: (line: string) => void): (chunk: Buffer) => void {
  let buf = ''
  return (chunk) => {
    buf += chunk.toString('utf8')
    let idx: number
    while ((idx = buf.search(/\r?\n|\r/)) >= 0) {
      const line = buf.slice(0, idx)
      const sepLen = buf[idx] === '\r' && buf[idx + 1] === '\n' ? 2 : 1
      buf = buf.slice(idx + sepLen)
      if (line) cb(line)
    }
  }
}

/** Spawns a helper process (ffmpeg / yt-dlp) without a console window and collects its output. */
export function runTool(path: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    let child: ChildProcess
    try {
      child = spawn(path, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (err) {
      reject(err)
      return
    }
    opts.onSpawn?.(child)
    if (opts.lowPriority && child.pid) {
      try {
        setPriority(child.pid, osConstants.priority.PRIORITY_BELOW_NORMAL)
      } catch {
        /* not fatal */
      }
    }
    let stdout = ''
    let stderr = ''
    const MAX = 4 * 1024 * 1024
    const outLines = opts.onStdoutLine ? lineSplitter(opts.onStdoutLine) : null
    const errLines = opts.onStderrLine ? lineSplitter(opts.onStderrLine) : null
    child.stdout?.on('data', (d: Buffer) => {
      if (stdout.length < MAX) stdout += d.toString('utf8')
      outLines?.(d)
    })
    child.stderr?.on('data', (d: Buffer) => {
      if (stderr.length < MAX) stderr += d.toString('utf8')
      errLines?.(d)
    })
    child.on('error', reject)
    child.on('close', (code, signal) => resolve({ code, stdout, stderr, killed: signal !== null || child.killed }))
  })
}

/** Kills a process and its children (yt-dlp spawns ffmpeg). */
export function killTree(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null) return
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => undefined)
  } else {
    child.kill('SIGKILL')
  }
}
