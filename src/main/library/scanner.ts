import { promises as fs, watch, type FSWatcher } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { isMediaFile } from '@shared/formats'
import type { ScanProgress, Track } from '@shared/types'
import { db } from '../db/database'
import { broadcast } from '../ipc'
import { settings } from '../settings'
import { analysisQueue } from '../audio/analysis'
import { findFolderArtwork, storeArtwork, storeArtworkFromFile } from './artwork'
import { fallbackMedia, quickHash, readMedia, type ParsedMedia } from './metadata'
import { insertTrack, trackById, trackRowByPath, tracksByIds, updateTrackFromFile } from './repo'

const SKIP_DIRS = new Set(['$recycle.bin', 'system volume information', 'node_modules', '.git'])

export function normalizePath(p: string): string {
  return resolve(p)
}

async function walk(root: string, out: string[], signal: { cancelled: boolean }): Promise<void> {
  const stack = [root]
  while (stack.length) {
    if (signal.cancelled) return
    const dir = stack.pop() as string
    let entries: import('node:fs').Dirent[]
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue
      const full = join(dir, e.name)
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name.toLowerCase())) stack.push(full)
      } else if (e.isFile() && isMediaFile(e.name)) {
        out.push(full)
      }
    }
  }
}

interface FolderRow {
  id: number
  path: string
}

function folderFor(path: string, folders: FolderRow[]): number | null {
  const lower = path.toLowerCase()
  let best: FolderRow | null = null
  for (const f of folders) {
    const prefix = f.path.toLowerCase().endsWith(sep) ? f.path.toLowerCase() : f.path.toLowerCase() + sep
    if (lower.startsWith(prefix) && (!best || f.path.length > best.path.length)) best = f
  }
  return best?.id ?? null
}

async function resolveArtwork(path: string, media: ParsedMedia): Promise<string | null> {
  try {
    if (media.picture) {
      const id = await storeArtwork(media.picture.data)
      if (id) return id
    }
    const folderImage = await findFolderArtwork(path)
    if (folderImage) return await storeArtworkFromFile(folderImage)
  } catch (err) {
    console.warn('[scanner] artwork failed for', path, (err as Error).message)
  }
  return null
}

function saveEmbeddedLyrics(trackId: number, media: ParsedMedia): void {
  if (!media.lyrics) return
  db().run(
    `INSERT INTO lyrics(track_id, text, synced, source, updated_at) VALUES(?, ?, ?, 'embedded', ?)
     ON CONFLICT(track_id) DO UPDATE SET text = excluded.text, synced = excluded.synced, updated_at = excluded.updated_at
     WHERE lyrics.source = 'embedded'`,
    trackId,
    media.lyrics.text,
    media.lyrics.synced,
    Date.now()
  )
}

export interface AddFileOptions {
  folderId?: number | null
  overrides?: Partial<Pick<ParsedMedia, 'title' | 'artist' | 'album'>>
  sourceUrl?: string | null
  artworkFile?: string | null
  /** Explicit user import: lifts a previous exclusion of this path. */
  explicit?: boolean
}

export function isExcluded(path: string): boolean {
  return Boolean(db().get('SELECT 1 AS x FROM excluded_paths WHERE path = ?', path))
}

/**
 * Adds or refreshes a single file. Returns the track id (or null if the file is unreadable).
 * Idempotent: an unchanged, already-known file is returned as-is.
 */
export async function addOrUpdateFile(rawPath: string, opts: AddFileOptions = {}): Promise<{ id: number; change: 'added' | 'updated' | 'unchanged' } | null> {
  const path = normalizePath(rawPath)
  let stat: import('node:fs').Stats
  try {
    stat = await fs.stat(path)
  } catch {
    return null
  }
  if (!stat.isFile()) return null
  if (opts.explicit) db().run('DELETE FROM excluded_paths WHERE path = ?', path)
  else if (isExcluded(path)) return null
  const mtime = Math.round(stat.mtimeMs)
  const existing = trackRowByPath(path)
  const folders = db().all<FolderRow>('SELECT id, path FROM library_folders')
  const folderId = opts.folderId !== undefined ? opts.folderId : folderFor(path, folders)

  if (existing && existing.file_size === stat.size && existing.file_mtime === mtime && !opts.overrides) {
    if (existing.missing || existing.deleted_at !== null) {
      db().run('UPDATE tracks SET missing = 0 WHERE id = ?', existing.id)
      return { id: existing.id, change: 'updated' }
    }
    return { id: existing.id, change: 'unchanged' }
  }

  let media: ParsedMedia
  try {
    media = await readMedia(path)
  } catch (err) {
    console.warn('[scanner] metadata failed for', path, (err as Error).message)
    media = fallbackMedia(path)
  }
  let artworkId: string | null = null
  if (opts.artworkFile) {
    artworkId = await storeArtworkFromFile(opts.artworkFile).catch(() => null)
  }
  if (!artworkId) artworkId = await resolveArtwork(path, media)
  const hash = await quickHash(path, stat.size).catch(() => null)

  if (existing) {
    updateTrackFromFile(
      existing.id,
      { folderId, size: stat.size, mtime, media, artworkId, quickHash: hash },
      existing.meta_edited === 1,
      existing.artwork_custom === 1
    )
    if (opts.overrides) {
      const o = opts.overrides
      db().run(
        'UPDATE tracks SET title = COALESCE(?, title), artist = COALESCE(?, artist), album = COALESCE(?, album), meta_edited = 1 WHERE id = ?',
        o.title || null,
        o.artist ?? null,
        o.album ?? null,
        existing.id
      )
    }
    saveEmbeddedLyrics(existing.id, media)
    return { id: existing.id, change: 'updated' }
  }

  const id = insertTrack({
    path,
    folderId,
    size: stat.size,
    mtime,
    media,
    artworkId,
    quickHash: hash,
    sourceUrl: opts.sourceUrl ?? null,
    overrides: opts.overrides
  })
  saveEmbeddedLyrics(id, media)
  return { id, change: 'added' }
}

/* ───────────────────────────── Full / incremental scanning ───────────────────────────── */

const idle = (): ScanProgress => ({
  active: false,
  phase: 'idle',
  done: 0,
  total: 0,
  added: 0,
  updated: 0,
  removed: 0,
  current: null
})

class Scanner {
  progress: ScanProgress = idle()
  private running: Promise<void> | null = null
  private rerun = false
  private signal = { cancelled: false }
  private lastEmit = 0

  private emit(force = false): void {
    const now = Date.now()
    if (!force && now - this.lastEmit < 250) return
    this.lastEmit = now
    broadcast('library.scanProgress', { ...this.progress })
  }

  /** Scans every library folder. Concurrent calls coalesce into one follow-up run. */
  scanAll(): Promise<void> {
    if (this.running) {
      this.rerun = true
      return this.running
    }
    this.running = this.doScanAll()
      .catch((err) => console.error('[scanner] scan failed', err))
      .finally(() => {
        this.running = null
        if (this.rerun) {
          this.rerun = false
          void this.scanAll()
        }
      })
    return this.running
  }

  cancel(): void {
    this.signal.cancelled = true
  }

  private async doScanAll(): Promise<void> {
    this.signal = { cancelled: false }
    const folders = db().all<FolderRow>('SELECT id, path FROM library_folders')
    this.progress = { ...idle(), active: true, phase: 'discovering' }
    this.emit(true)

    const found: string[] = []
    for (const f of folders) {
      try {
        await fs.access(f.path)
      } catch {
        continue // an unplugged drive must not mark its tracks as missing
      }
      await walk(f.path, found, this.signal)
    }
    const reachable = new Set<number>()
    for (const f of folders) {
      try {
        await fs.access(f.path)
        reachable.add(f.id)
      } catch {
        /* unreachable */
      }
    }

    this.progress.phase = 'reading'
    this.progress.total = found.length
    this.emit(true)

    const seen = new Set(found.map((p) => normalizePath(p).toLowerCase()))
    const batch: number[] = []
    const flush = () => {
      if (!batch.length) return
      broadcast('library.changed', { upserted: tracksByIds(batch.splice(0)), removed: [] })
    }

    let cursor = 0
    const worker = async () => {
      while (cursor < found.length && !this.signal.cancelled) {
        const file = found[cursor++]
        this.progress.current = file
        const res = await addOrUpdateFile(file).catch((err) => {
          console.warn('[scanner] failed', file, err)
          return null
        })
        if (res && res.change !== 'unchanged') {
          if (res.change === 'added') this.progress.added++
          else this.progress.updated++
          batch.push(res.id)
          if (batch.length >= 40) flush()
        }
        this.progress.done++
        this.emit()
      }
    }
    await Promise.all([worker(), worker(), worker(), worker()])
    flush()

    // Tracks inside reachable library folders that were not found on disk → missing.
    this.progress.phase = 'checking'
    this.emit(true)
    const candidates = db().all<{ id: number; path: string; folder_id: number | null; missing: number }>(
      'SELECT id, path, folder_id, missing FROM tracks WHERE folder_id IS NOT NULL AND deleted_at IS NULL'
    )
    const newlyMissing: number[] = []
    for (const t of candidates) {
      if (t.folder_id === null || !reachable.has(t.folder_id)) continue
      if (!seen.has(t.path.toLowerCase()) && !t.missing) newlyMissing.push(t.id)
    }
    if (newlyMissing.length) {
      db().tx(() => {
        for (const id of newlyMissing) db().run('UPDATE tracks SET missing = 1 WHERE id = ?', id)
      })
      this.progress.removed = newlyMissing.length
      broadcast('library.changed', { upserted: tracksByIds(newlyMissing), removed: [] })
    }

    this.progress = { ...this.progress, active: false, phase: 'done', current: null }
    this.emit(true)
    analysisQueue.enqueueUnanalysed()
  }
}

export const scanner = new Scanner()

/** Verifies every non-deleted track still exists on disk. */
export async function checkMissing(): Promise<{ missing: number; checked: number }> {
  const rows = db().all<{ id: number; path: string; missing: number }>('SELECT id, path, missing FROM tracks WHERE deleted_at IS NULL')
  const changed: number[] = []
  let missing = 0
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    let exists = true
    try {
      await fs.access(r.path)
    } catch {
      exists = false
    }
    if (!exists) missing++
    if (exists === Boolean(r.missing)) {
      db().run('UPDATE tracks SET missing = ? WHERE id = ?', exists ? 0 : 1, r.id)
      changed.push(r.id)
    }
    if (i % 200 === 199) await new Promise((res) => setImmediate(res))
  }
  if (changed.length) broadcast('library.changed', { upserted: tracksByIds(changed), removed: [] })
  return { missing, checked: rows.length }
}

/* ───────────────────────────── Folder watching ───────────────────────────── */

const watchers = new Map<number, FSWatcher>()
const pendingPaths = new Set<string>()
let watchTimer: NodeJS.Timeout | null = null

async function processPending(): Promise<void> {
  watchTimer = null
  const list = [...pendingPaths]
  pendingPaths.clear()
  const upserted: Track[] = []
  for (const p of list) {
    let exists = true
    try {
      await fs.access(p)
    } catch {
      exists = false
    }
    if (exists) {
      const res = await addOrUpdateFile(p).catch(() => null)
      if (res && res.change !== 'unchanged') {
        const t = trackById(res.id)
        if (t) upserted.push(t)
        if (res.change === 'added') analysisQueue.enqueue([res.id], false)
      }
    } else {
      const row = trackRowByPath(normalizePath(p))
      if (row && !row.missing) {
        db().run('UPDATE tracks SET missing = 1 WHERE id = ?', row.id)
        const t = trackById(row.id)
        if (t) upserted.push(t)
      }
    }
  }
  if (upserted.length) broadcast('library.changed', { upserted, removed: [] })
}

export function startWatching(): void {
  stopWatching()
  if (!settings().library.autoScan) return
  for (const f of db().all<FolderRow>('SELECT id, path FROM library_folders')) {
    try {
      const w = watch(f.path, { recursive: true, persistent: false }, (_event, filename) => {
        if (!filename) return
        const full = join(f.path, filename.toString())
        if (!isMediaFile(full)) return
        pendingPaths.add(full)
        if (watchTimer) clearTimeout(watchTimer)
        watchTimer = setTimeout(() => void processPending(), 1500)
      })
      w.on('error', () => w.close())
      watchers.set(f.id, w)
    } catch (err) {
      console.warn('[scanner] cannot watch', f.path, (err as Error).message)
    }
  }
}

export function stopWatching(): void {
  for (const w of watchers.values()) w.close()
  watchers.clear()
}
