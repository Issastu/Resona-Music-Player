/**
 * Loudness analysis (EBU R128 / ITU-R BS.1770-4) using ffmpeg's `ebur128` filter:
 * integrated loudness, loudness range, 4× oversampled true peak, plus a 100 ms momentary-loudness
 * contour that the player draws in its seek bar. Runs in the background at below-normal priority.
 */
import { cpus } from 'node:os'
import type { ChildProcess } from 'node:child_process'
import type { AnalysisProgress } from '@shared/types'
import { db } from '../db/database'
import { broadcast } from '../ipc'
import { settings } from '../settings'
import { findFfmpeg, killTree, runTool } from '../system/tools'
import { trackById } from '../library/repo'

export interface LoudnessResult {
  integrated: number
  range: number
  truePeak: number
  contour: string | null
}

const CONTOUR_POINTS = 200

function parseNumber(s: string | undefined): number | null {
  if (!s) return null
  if (/^-inf/i.test(s)) return -200
  const n = Number.parseFloat(s)
  return Number.isFinite(n) ? n : null
}

/** Exported for unit tests. */
export function parseEbur128(stderr: string): { integrated: number; range: number; truePeak: number } | null {
  const idx = stderr.lastIndexOf('Summary:')
  if (idx < 0) return null
  const summary = stderr.slice(idx)
  const integrated = parseNumber(/\bI:\s+(-?[\d.]+|-inf)\s+LUFS/.exec(summary)?.[1])
  const range = parseNumber(/\bLRA:\s+(-?[\d.]+|-inf)\s+LU\b/.exec(summary)?.[1])
  const truePeak = parseNumber(/True peak:\s+Peak:\s+(-?[\d.]+|-inf)\s+dBFS/.exec(summary)?.[1])
  if (integrated === null || truePeak === null) return null
  return { integrated, range: range ?? 0, truePeak }
}

const FRAME_RE = /\bt:\s*[\d.]+\s+TARGET:\S+\s+LUFS\s+M:\s*(-?[\d.]+|-inf)/

/** Exported for unit tests: momentary loudness values → base64 contour of CONTOUR_POINTS bytes. */
export function buildContour(momentary: number[]): string | null {
  if (momentary.length < 10) return null
  const out = new Uint8Array(CONTOUR_POINTS)
  for (let i = 0; i < CONTOUR_POINTS; i++) {
    const a = Math.floor((i * momentary.length) / CONTOUR_POINTS)
    const b = Math.max(a + 1, Math.floor(((i + 1) * momentary.length) / CONTOUR_POINTS))
    let energy = 0
    for (let j = a; j < b; j++) energy += Math.pow(10, Math.max(-70, momentary[j]) / 10)
    const lufs = 10 * Math.log10(energy / (b - a))
    out[i] = Math.round(Math.min(1, Math.max(0, (lufs + 50) / 50)) * 255)
  }
  return Buffer.from(out).toString('base64')
}

export async function analyzeFile(file: string, onSpawn?: (c: ChildProcess) => void): Promise<LoudnessResult> {
  const ff = await findFfmpeg()
  if (!ff) throw new Error('ffmpeg is not available')
  const momentary: number[] = []
  const result = await runTool(
    ff.path,
    ['-hide_banner', '-nostats', '-nostdin', '-i', file, '-map', '0:a:0', '-vn', '-sn', '-dn', '-af', 'ebur128=peak=true', '-f', 'null', '-'],
    {
      lowPriority: true,
      onSpawn,
      onStderrLine: (line) => {
        const m = FRAME_RE.exec(line)
        if (m) momentary.push(parseNumber(m[1]) ?? -120)
      }
    }
  )
  if (result.killed) throw new Error('canceled')
  const parsed = parseEbur128(result.stderr)
  if (result.code !== 0 || !parsed) {
    const tail = result.stderr.trim().split(/\r?\n/).slice(-2).join(' ').slice(0, 300)
    throw new Error(tail || `ffmpeg exited with code ${result.code}`)
  }
  // Skip the first 300 ms: the 400 ms momentary window is not yet filled.
  return { ...parsed, contour: buildContour(momentary.slice(3)) }
}

/* ───────────────────────────── Queue ───────────────────────────── */

class AnalysisQueue {
  private priority: number[] = []
  private normal: number[] = []
  private queued = new Set<number>()
  private running = new Map<number, ChildProcess | null>()
  private done = 0
  private failed = 0
  private available = true
  private lastBroadcast = 0
  private broadcastTimer: NodeJS.Timeout | null = null
  private readonly concurrency = Math.max(1, Math.min(3, Math.floor(cpus().length / 4)))
  private paused = false

  enqueue(ids: number[], priority: boolean): void {
    for (const id of ids) {
      if (this.running.has(id)) continue
      if (this.queued.has(id)) {
        if (priority) {
          this.normal = this.normal.filter((x) => x !== id)
          if (!this.priority.includes(id)) this.priority.unshift(id)
        }
        continue
      }
      this.queued.add(id)
      if (priority) this.priority.unshift(id)
      else this.normal.push(id)
    }
    this.pump()
    this.notify()
  }

  enqueueUnanalysed(): void {
    if (!settings().library.analyzeLoudness) return
    const rows = db().all<{ id: number }>(
      'SELECT id FROM tracks WHERE analyzed_at IS NULL AND deleted_at IS NULL AND missing = 0 ORDER BY last_played_at DESC NULLS LAST, added_at DESC'
    )
    this.enqueue(
      rows.map((r) => r.id),
      false
    )
  }

  /** Drop everything queued (e.g. when analysis is switched off). */
  clear(): void {
    this.priority = []
    this.normal = []
    this.queued.clear()
    for (const child of this.running.values()) if (child) killTree(child)
    this.notify()
  }

  setPaused(paused: boolean): void {
    this.paused = paused
    if (!paused) this.pump()
  }

  status(): AnalysisProgress {
    const current = this.running.keys().next()
    return {
      active: this.running.size > 0 || this.queued.size > 0,
      pending: this.queued.size + this.running.size,
      done: this.done,
      failed: this.failed,
      currentTrackId: current.done ? null : current.value,
      available: this.available
    }
  }

  private notify(): void {
    const now = Date.now()
    const emit = () => {
      this.broadcastTimer = null
      this.lastBroadcast = Date.now()
      broadcast('library.analysisProgress', this.status())
    }
    if (now - this.lastBroadcast > 400) emit()
    else if (!this.broadcastTimer) this.broadcastTimer = setTimeout(emit, 400)
  }

  private next(): number | undefined {
    return this.priority.shift() ?? this.normal.shift()
  }

  private pump(): void {
    if (this.paused) return
    while (this.running.size < this.concurrency) {
      const id = this.next()
      if (id === undefined) break
      this.queued.delete(id)
      this.running.set(id, null)
      void this.process(id).finally(() => {
        this.running.delete(id)
        this.notify()
        this.pump()
      })
    }
  }

  private async process(id: number): Promise<void> {
    const row = db().get<{ path: string; missing: number; deleted_at: number | null }>(
      'SELECT path, missing, deleted_at FROM tracks WHERE id = ?',
      id
    )
    if (!row || row.missing || row.deleted_at) return
    try {
      const r = await analyzeFile(row.path, (child) => this.running.set(id, child))
      this.available = true
      db().run(
        `UPDATE tracks SET loudness_lufs = ?, true_peak_dbtp = ?, loudness_range = ?, contour = ?, analyzed_at = ?, analysis_error = NULL WHERE id = ?`,
        r.integrated,
        r.truePeak,
        r.range,
        r.contour,
        Date.now(),
        id
      )
      this.done++
    } catch (err) {
      const message = (err as Error).message
      if (message === 'canceled') return
      if (message === 'ffmpeg is not available') {
        this.available = false
        this.clear()
        return
      }
      db().run('UPDATE tracks SET analyzed_at = ?, analysis_error = ? WHERE id = ?', Date.now(), message.slice(0, 300), id)
      this.failed++
    }
    const track = trackById(id)
    if (track) {
      broadcast('library.changed', { upserted: [track], removed: [] })
      if (track.hasContour) broadcast('library.contourReady', { trackId: id })
    }
  }
}

export const analysisQueue = new AnalysisQueue()

export function getContour(id: number): string | null {
  return db().get<{ contour: string | null }>('SELECT contour FROM tracks WHERE id = ?', id)?.contour ?? null
}

export function resetAnalysis(ids: number[] | 'all'): void {
  if (ids === 'all') {
    db().run(
      'UPDATE tracks SET analyzed_at = NULL, analysis_error = NULL, loudness_lufs = NULL, true_peak_dbtp = NULL, loudness_range = NULL, contour = NULL'
    )
  } else {
    for (const id of ids)
      db().run(
        'UPDATE tracks SET analyzed_at = NULL, analysis_error = NULL, loudness_lufs = NULL, true_peak_dbtp = NULL, loudness_range = NULL, contour = NULL WHERE id = ?',
        id
      )
  }
}
