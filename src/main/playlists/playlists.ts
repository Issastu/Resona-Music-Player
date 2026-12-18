import { dialog, nativeImage, BrowserWindow } from 'electron'
import { promises as fs, existsSync } from 'node:fs'
import { dirname, isAbsolute, resolve, basename, extname } from 'node:path'
import { evaluateSmart, SMART_TEMPLATES } from '@shared/smart'
import type {
  PlaylistDetail,
  PlaylistFolder,
  PlaylistSummary,
  PlaylistsSnapshot,
  SmartRules,
  SortSpec,
  Track
} from '@shared/types'
import { db } from '../db/database'
import { broadcast, handle } from '../ipc'
import { allTracks, trackById } from '../library/repo'
import { addOrUpdateFile } from '../library/scanner'
import { getAppState, setAppState } from '../settings'

interface PlaylistRow {
  id: number
  name: string
  description: string
  folder_id: number | null
  position: number
  kind: 'manual' | 'smart'
  rules: string | null
  sort: string
  has_artwork: number
  artwork_version: number
  created_at: number
  updated_at: number
  track_count: number
  duration_ms: number
}

const DEFAULT_SORT: SortSpec = { field: 'manual', dir: 'asc' }

function parseJson<T>(s: string | null, fallback: T): T {
  if (!s) return fallback
  try {
    return JSON.parse(s) as T
  } catch {
    return fallback
  }
}

function rowToSummary(r: PlaylistRow, smartStats?: { count: number; duration: number }): PlaylistSummary {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    folderId: r.folder_id,
    position: r.position,
    kind: r.kind,
    rules: r.kind === 'smart' ? parseJson<SmartRules | null>(r.rules, null) : null,
    sort: parseJson<SortSpec>(r.sort, DEFAULT_SORT),
    hasArtwork: r.has_artwork === 1,
    artworkVersion: r.artwork_version,
    trackCount: smartStats ? smartStats.count : r.track_count,
    durationMs: smartStats ? smartStats.duration : r.duration_ms,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  }
}

const SUMMARY_SQL = `SELECT p.id, p.name, p.description, p.folder_id, p.position, p.kind, p.rules, p.sort,
  (p.artwork IS NOT NULL) AS has_artwork, p.artwork_version, p.created_at, p.updated_at,
  (SELECT COUNT(*) FROM playlist_tracks pt JOIN tracks t ON t.id = pt.track_id WHERE pt.playlist_id = p.id AND t.deleted_at IS NULL) AS track_count,
  (SELECT COALESCE(SUM(t.duration_ms), 0) FROM playlist_tracks pt JOIN tracks t ON t.id = pt.track_id WHERE pt.playlist_id = p.id AND t.deleted_at IS NULL) AS duration_ms
  FROM playlists p`

export function listPlaylists(): PlaylistsSnapshot {
  const rows = db().all<PlaylistRow>(`${SUMMARY_SQL} ORDER BY p.position, p.id`)
  let tracks: Track[] | null = null
  const playlists = rows.map((r) => {
    if (r.kind !== 'smart') return rowToSummary(r)
    tracks ??= allTracks()
    const rules = parseJson<SmartRules | null>(r.rules, null)
    const list = rules ? evaluateSmart(tracks, rules) : []
    return rowToSummary(r, { count: list.length, duration: list.reduce((s, t) => s + t.durationMs, 0) })
  })
  const folders = db()
    .all<{ id: number; name: string; position: number; collapsed: number }>(
      'SELECT id, name, position, collapsed FROM playlist_folders ORDER BY position, id'
    )
    .map((f): PlaylistFolder => ({ id: f.id, name: f.name, position: f.position, collapsed: f.collapsed === 1 }))
  return { playlists, folders }
}

function summary(id: number): PlaylistSummary | null {
  return listPlaylists().playlists.find((p) => p.id === id) ?? null
}

export function getPlaylist(id: number): PlaylistDetail | null {
  const s = summary(id)
  if (!s) return null
  if (s.kind === 'smart') {
    const list = s.rules ? evaluateSmart(allTracks(), s.rules) : []
    return { ...s, entries: list.map((t) => ({ entryId: -t.id, trackId: t.id, addedAt: t.addedAt })) }
  }
  const entries = db().all<{ entryId: number; trackId: number; addedAt: number }>(
    'SELECT id AS entryId, track_id AS trackId, added_at AS addedAt FROM playlist_tracks WHERE playlist_id = ? ORDER BY position, id',
    id
  )
  return { ...s, entries }
}

function changed(contentOf?: number): void {
  broadcast('playlists.changed', listPlaylists())
  if (contentOf !== undefined) broadcast('playlists.contentChanged', { playlistId: contentOf })
}

function touch(id: number): void {
  db().run('UPDATE playlists SET updated_at = ? WHERE id = ?', Date.now(), id)
}

function nextPosition(): number {
  return (db().get<{ m: number | null }>('SELECT MAX(position) AS m FROM playlists')?.m ?? -1) + 1
}

function cleanName(name: string): string {
  const n = (name ?? '').trim().slice(0, 200)
  if (!n) throw new Error('Please give the playlist a name.')
  return n
}

export function createPlaylist(input: {
  name: string
  description?: string
  folderId?: number | null
  trackIds?: number[]
  kind?: 'manual' | 'smart'
  rules?: SmartRules | null
}): PlaylistSummary {
  const now = Date.now()
  const kind = input.kind === 'smart' ? 'smart' : 'manual'
  const id = db().tx(() => {
    const r = db().run(
      `INSERT INTO playlists(name, description, folder_id, position, kind, rules, sort, created_at, updated_at)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      cleanName(input.name),
      (input.description ?? '').slice(0, 2000),
      input.folderId ?? null,
      nextPosition(),
      kind,
      kind === 'smart' ? JSON.stringify(input.rules ?? SMART_TEMPLATES[0].rules) : null,
      JSON.stringify(DEFAULT_SORT),
      now,
      now
    )
    if (kind === 'manual' && input.trackIds?.length) insertEntries(r.lastId, input.trackIds, null)
    return r.lastId
  })
  changed(id)
  return summary(id) as PlaylistSummary
}

function insertEntries(playlistId: number, trackIds: number[], index: number | null): number {
  const existing = db().all<{ id: number }>('SELECT id FROM playlist_tracks WHERE playlist_id = ? ORDER BY position, id', playlistId)
  const at = index === null || index < 0 || index > existing.length ? existing.length : index
  const now = Date.now()
  const valid = trackIds.filter((id) => db().get('SELECT 1 AS x FROM tracks WHERE id = ?', id))
  // Shift the tail, then insert the new block.
  for (let i = existing.length - 1; i >= at; i--) {
    db().run('UPDATE playlist_tracks SET position = ? WHERE id = ?', i + valid.length, existing[i].id)
  }
  valid.forEach((trackId, i) => {
    db().run('INSERT INTO playlist_tracks(playlist_id, track_id, position, added_at) VALUES(?, ?, ?, ?)', playlistId, trackId, at + i, now)
  })
  return valid.length
}

/** Appends tracks to a manual playlist (used by the importer). Returns how many were added. */
export function appendToPlaylist(playlistId: number, trackIds: number[]): number {
  requireManual(playlistId)
  const n = db().tx(() => insertEntries(playlistId, trackIds, null))
  touch(playlistId)
  changed(playlistId)
  return n
}

function requireManual(id: number): void {
  const row = db().get<{ kind: string }>('SELECT kind FROM playlists WHERE id = ?', id)
  if (!row) throw new Error('Playlist not found')
  if (row.kind !== 'manual') throw new Error('Smart playlists are filled automatically by their rules.')
}

function renumber(playlistId: number, orderedIds: number[]): void {
  orderedIds.forEach((entryId, i) => db().run('UPDATE playlist_tracks SET position = ? WHERE id = ?', i, entryId))
  void playlistId
}

async function encodeArtwork(imagePath: string): Promise<Buffer> {
  const data = await fs.readFile(imagePath)
  const img = nativeImage.createFromBuffer(data)
  if (img.isEmpty()) throw new Error('That image could not be read. Use a JPEG or PNG file.')
  const { width, height } = img.getSize()
  const side = Math.min(width, height)
  // Centre-crop to a square, then scale to 600 px.
  const cropped = img.crop({ x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side })
  const scaled = side > 600 ? cropped.resize({ width: 600, height: 600, quality: 'best' }) : cropped
  return scaled.toJPEG(90)
}

export function playlistArtwork(id: number): Buffer | null {
  const row = db().get<{ artwork: Uint8Array | null }>('SELECT artwork FROM playlists WHERE id = ?', id)
  return row?.artwork ? Buffer.from(row.artwork) : null
}

/* ───────────────────────────── Import / export ───────────────────────────── */

function m3uEscape(s: string): string {
  return s.replace(/[\r\n]+/g, ' ')
}

async function exportPlaylist(id: number, format: 'm3u8' | 'json', trackIds: number[]): Promise<string | null> {
  const p = summary(id)
  if (!p) throw new Error('Playlist not found')
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const safe = p.name.replace(/[<>:"/\\|?*]+/g, '_')
  const res = await dialog.showSaveDialog(win, {
    title: 'Export playlist',
    defaultPath: `${safe}.${format === 'json' ? 'resona.json' : 'm3u8'}`,
    filters:
      format === 'json'
        ? [{ name: 'Resona playlist (with volume profile)', extensions: ['json'] }]
        : [{ name: 'M3U8 playlist', extensions: ['m3u8'] }]
  })
  if (res.canceled || !res.filePath) return null
  const tracks = trackIds.map((tid) => trackById(tid)).filter((t): t is Track => t !== null)
  if (format === 'm3u8') {
    const lines = ['#EXTM3U', `#PLAYLIST:${m3uEscape(p.name)}`]
    for (const t of tracks) {
      lines.push(`#EXTINF:${Math.round(t.durationMs / 1000)},${m3uEscape(t.artist ? `${t.artist} - ${t.title}` : t.title)}`)
      lines.push(t.path)
    }
    await fs.writeFile(res.filePath, lines.join('\r\n') + '\r\n', 'utf8')
  } else {
    const volumes = new Map(
      db()
        .all<{ track_id: number; volume: number }>('SELECT track_id, volume FROM playlist_track_volumes WHERE playlist_id = ?', id)
        .map((r) => [r.track_id, r.volume])
    )
    const doc = {
      format: 'resona-playlist',
      version: 1,
      name: p.name,
      description: p.description,
      exportedAt: new Date().toISOString(),
      tracks: tracks.map((t) => ({
        path: t.path,
        title: t.title,
        artist: t.artist,
        album: t.album,
        durationMs: t.durationMs,
        volume: volumes.get(t.id) ?? null
      }))
    }
    await fs.writeFile(res.filePath, JSON.stringify(doc, null, 2), 'utf8')
  }
  return res.filePath
}

interface ImportEntry {
  path: string
  title?: string
  artist?: string
  volume?: number | null
}

function parseM3u(text: string, baseDir: string): ImportEntry[] {
  const out: ImportEntry[] = []
  let pendingTitle: string | undefined
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (line.startsWith('#EXTINF:')) {
      pendingTitle = line.slice(line.indexOf(',') + 1).trim()
      continue
    }
    if (line.startsWith('#')) continue
    let p = line
    if (p.startsWith('file:///')) p = decodeURIComponent(p.slice(8))
    if (!isAbsolute(p)) p = resolve(baseDir, p)
    const entry: ImportEntry = { path: p }
    if (pendingTitle?.includes(' - ')) {
      const i = pendingTitle.indexOf(' - ')
      entry.artist = pendingTitle.slice(0, i)
      entry.title = pendingTitle.slice(i + 3)
    } else if (pendingTitle) entry.title = pendingTitle
    pendingTitle = undefined
    out.push(entry)
  }
  return out
}

async function importPlaylists(): Promise<{ imported: PlaylistSummary[]; missing: number; added: number }> {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const res = await dialog.showOpenDialog(win, {
    title: 'Import playlists',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Playlists', extensions: ['m3u', 'm3u8', 'json'] }]
  })
  if (res.canceled) return { imported: [], missing: 0, added: 0 }
  const imported: PlaylistSummary[] = []
  let missing = 0
  let added = 0
  for (const file of res.filePaths) {
    const text = (await fs.readFile(file, 'utf8')).replace(/^﻿/, '')
    let name = basename(file, extname(file)).replace(/\.resona$/, '')
    let description = ''
    let entries: ImportEntry[]
    if (extname(file).toLowerCase() === '.json') {
      const doc = JSON.parse(text) as { format?: string; name?: string; description?: string; tracks?: ImportEntry[] }
      if (doc.format !== 'resona-playlist' || !Array.isArray(doc.tracks)) throw new Error(`${basename(file)} is not a Resona playlist file.`)
      name = doc.name || name
      description = doc.description || ''
      entries = doc.tracks.filter((t) => typeof t.path === 'string')
    } else {
      const m = /^#PLAYLIST:(.+)$/m.exec(text)
      if (m) name = m[1].trim()
      entries = parseM3u(text, dirname(file))
    }
    const ids: number[] = []
    const volumes: { trackId: number; volume: number }[] = []
    for (const e of entries) {
      let id = db().get<{ id: number }>('SELECT id FROM tracks WHERE path = ?', resolve(e.path))?.id ?? null
      if (id === null && existsSync(e.path)) {
        const r = await addOrUpdateFile(e.path, { explicit: true })
        if (r) {
          id = r.id
          if (r.change === 'added') added++
        }
      }
      if (id === null && e.title && e.artist) {
        id =
          db().get<{ id: number }>(
            'SELECT id FROM tracks WHERE lower(title) = lower(?) AND lower(artist) = lower(?) AND deleted_at IS NULL LIMIT 1',
            e.title,
            e.artist
          )?.id ?? null
      }
      if (id === null) {
        missing++
        continue
      }
      ids.push(id)
      if (typeof e.volume === 'number' && e.volume >= 0 && e.volume <= 1) volumes.push({ trackId: id, volume: e.volume })
    }
    const created = createPlaylist({ name, description, trackIds: ids })
    for (const v of volumes) {
      db().run(
        'INSERT OR REPLACE INTO playlist_track_volumes(playlist_id, track_id, volume, updated_at) VALUES(?, ?, ?, ?)',
        created.id,
        v.trackId,
        v.volume,
        Date.now()
      )
    }
    imported.push(created)
  }
  if (added) broadcast('library.changed', { upserted: allTracks(), removed: [] })
  return { imported, missing, added }
}

/** First run: create the example smart playlists in a "Smart playlists" folder. */
export function seedSmartPlaylists(): void {
  if (getAppState<boolean>('seededSmartPlaylists')) return
  db().tx(() => {
    const now = Date.now()
    const folder = db().run('INSERT INTO playlist_folders(name, position, collapsed, created_at) VALUES(?, 0, 0, ?)', 'Smart playlists', now)
    SMART_TEMPLATES.forEach((t, i) => {
      db().run(
        `INSERT INTO playlists(name, description, folder_id, position, kind, rules, sort, created_at, updated_at)
         VALUES(?, ?, ?, ?, 'smart', ?, ?, ?, ?)`,
        t.name,
        t.description,
        folder.lastId,
        i,
        JSON.stringify(t.rules),
        JSON.stringify(DEFAULT_SORT),
        now,
        now
      )
    })
    setAppState('seededSmartPlaylists', true)
  })
}

export function registerPlaylistIpc(): void {
  handle('playlists.list', () => listPlaylists())
  handle('playlists.get', (id) => getPlaylist(id))
  handle('playlists.create', (input) => createPlaylist(input))
  handle('playlists.update', (id, patch) => {
    if (!db().get('SELECT 1 AS x FROM playlists WHERE id = ?', id)) return null
    if (patch.name !== undefined) db().run('UPDATE playlists SET name = ? WHERE id = ?', cleanName(patch.name), id)
    if (patch.description !== undefined) db().run('UPDATE playlists SET description = ? WHERE id = ?', patch.description.slice(0, 2000), id)
    if (patch.folderId !== undefined) db().run('UPDATE playlists SET folder_id = ? WHERE id = ?', patch.folderId, id)
    if (patch.sort) db().run('UPDATE playlists SET sort = ? WHERE id = ?', JSON.stringify(patch.sort), id)
    if (patch.rules) db().run("UPDATE playlists SET rules = ? WHERE id = ? AND kind = 'smart'", JSON.stringify(patch.rules), id)
    touch(id)
    changed(patch.rules || patch.sort ? id : undefined)
    return summary(id)
  })
  handle('playlists.delete', (id) => {
    db().run('DELETE FROM playlists WHERE id = ?', id)
    changed()
  })
  handle('playlists.duplicate', (id) => {
    const src = db().get<PlaylistRow & { artwork: Uint8Array | null }>(
      'SELECT id, name, description, folder_id, kind, rules, sort, artwork FROM playlists WHERE id = ?',
      id
    )
    if (!src) return null
    const now = Date.now()
    const newId = db().tx(() => {
      const r = db().run(
        `INSERT INTO playlists(name, description, folder_id, position, kind, rules, sort, artwork, artwork_version, created_at, updated_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        `${src.name} (copy)`,
        src.description,
        src.folder_id,
        nextPosition(),
        src.kind,
        src.rules,
        src.sort,
        src.artwork,
        now,
        now
      )
      db().run(
        `INSERT INTO playlist_tracks(playlist_id, track_id, position, added_at)
         SELECT ?, track_id, position, added_at FROM playlist_tracks WHERE playlist_id = ? ORDER BY position`,
        r.lastId,
        id
      )
      // The copy starts with the same volume profile, after which the two are fully independent.
      db().run(
        `INSERT INTO playlist_track_volumes(playlist_id, track_id, volume, updated_at)
         SELECT ?, track_id, volume, ? FROM playlist_track_volumes WHERE playlist_id = ?`,
        r.lastId,
        now,
        id
      )
      return r.lastId
    })
    changed()
    return summary(newId)
  })
  handle('playlists.addTracks', (id, trackIds, index) => {
    requireManual(id)
    const n = db().tx(() => insertEntries(id, trackIds, index ?? null))
    touch(id)
    changed(id)
    return n
  })
  handle('playlists.removeEntries', (id, entryIds) => {
    requireManual(id)
    db().tx(() => {
      for (const e of entryIds) db().run('DELETE FROM playlist_tracks WHERE id = ? AND playlist_id = ?', e, id)
      const rest = db().all<{ id: number }>('SELECT id FROM playlist_tracks WHERE playlist_id = ? ORDER BY position, id', id)
      renumber(id, rest.map((r) => r.id))
    })
    touch(id)
    changed(id)
  })
  handle('playlists.moveEntries', (id, entryIds, toIndex) => {
    requireManual(id)
    db().tx(() => {
      const all = db()
        .all<{ id: number }>('SELECT id FROM playlist_tracks WHERE playlist_id = ? ORDER BY position, id', id)
        .map((r) => r.id)
      const moving = new Set(entryIds)
      const before = all.slice(0, Math.max(0, Math.min(toIndex, all.length))).filter((e) => !moving.has(e)).length
      const rest = all.filter((e) => !moving.has(e))
      const block = all.filter((e) => moving.has(e))
      rest.splice(before, 0, ...block)
      renumber(id, rest)
    })
    touch(id)
    changed(id)
  })
  handle('playlists.reorder', (layout) => {
    db().tx(() => {
      layout.forEach((p, i) => db().run('UPDATE playlists SET position = ?, folder_id = ? WHERE id = ?', i, p.folderId, p.id))
    })
    changed()
  })
  handle('playlists.setArtwork', async (id, imagePath) => {
    const blob = imagePath ? await encodeArtwork(imagePath) : null
    db().run('UPDATE playlists SET artwork = ?, artwork_version = artwork_version + 1 WHERE id = ?', blob, id)
    touch(id)
    changed()
  })
  handle('playlists.createFolder', (name) => {
    const pos = (db().get<{ m: number | null }>('SELECT MAX(position) AS m FROM playlist_folders')?.m ?? -1) + 1
    const n = (name ?? '').trim().slice(0, 120) || 'New folder'
    const r = db().run('INSERT INTO playlist_folders(name, position, collapsed, created_at) VALUES(?, ?, 0, ?)', n, pos, Date.now())
    changed()
    return { id: r.lastId, name: n, position: pos, collapsed: false }
  })
  handle('playlists.renameFolder', (id, name) => {
    const n = (name ?? '').trim().slice(0, 120)
    if (!n) throw new Error('Please give the folder a name.')
    db().run('UPDATE playlist_folders SET name = ? WHERE id = ?', n, id)
    changed()
  })
  handle('playlists.deleteFolder', (id) => {
    // Playlists inside move to the top level (ON DELETE SET NULL); nothing is lost.
    db().run('DELETE FROM playlist_folders WHERE id = ?', id)
    changed()
  })
  handle('playlists.setFolderCollapsed', (id, collapsed) => {
    db().run('UPDATE playlist_folders SET collapsed = ? WHERE id = ?', collapsed, id)
    changed()
  })
  handle('playlists.reorderFolders', (ids) => {
    db().tx(() => ids.forEach((id, i) => db().run('UPDATE playlist_folders SET position = ? WHERE id = ?', i, id)))
    changed()
  })
  handle('playlists.export', (id, format, trackIds) => exportPlaylist(id, format, trackIds))
  handle('playlists.import', () => importPlaylists())
}
