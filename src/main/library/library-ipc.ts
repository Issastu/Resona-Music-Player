import { shell } from 'electron'
import { promises as fs } from 'node:fs'
import { extname } from 'node:path'
import type { DuplicateGroup, LibraryFolder, MetadataPatch, Track } from '@shared/types'
import { db } from '../db/database'
import { broadcast, handle } from '../ipc'
import { settings } from '../settings'
import { analysisQueue, getContour, resetAnalysis } from '../audio/analysis'
import { fetchCoverArt, storeArtwork, storeArtworkFromFile, clearFolderArtworkCache, findFolderArtwork } from './artwork'
import { readMedia, writeTags } from './metadata'
import { allTracks, inClause, trackById, trackPath, tracksByIds } from './repo'
import { addOrUpdateFile, checkMissing, normalizePath, scanner, startWatching } from './scanner'
import { getLyrics, saveLyrics, searchLyricsOnline } from './lyrics'

function emitTracks(ids: number[]): void {
  if (ids.length) broadcast('library.changed', { upserted: tracksByIds(ids), removed: [] })
}

function folders(): LibraryFolder[] {
  return db().all<LibraryFolder>(
    `SELECT f.id, f.path, f.added_at AS addedAt,
       (SELECT COUNT(*) FROM tracks t WHERE t.folder_id = f.id AND t.deleted_at IS NULL) AS trackCount
     FROM library_folders f ORDER BY f.path`
  )
}

const TEXT_FIELDS: Record<string, string> = {
  title: 'title',
  artist: 'artist',
  album: 'album',
  albumArtist: 'album_artist',
  genre: 'genre'
}
const NUM_FIELDS: Record<string, string> = { year: 'year', trackNo: 'track_no', discNo: 'disc_no' }

function sanitizePatch(patch: MetadataPatch): MetadataPatch {
  const out: MetadataPatch = {}
  for (const key of Object.keys(TEXT_FIELDS) as (keyof MetadataPatch)[]) {
    const v = patch[key]
    if (typeof v === 'string') (out as Record<string, unknown>)[key] = v.trim().slice(0, 500)
  }
  for (const key of Object.keys(NUM_FIELDS) as (keyof MetadataPatch)[]) {
    const v = patch[key]
    if (v === null) (out as Record<string, unknown>)[key] = null
    else if (typeof v === 'number' && Number.isFinite(v)) (out as Record<string, unknown>)[key] = Math.max(0, Math.min(9999, Math.round(v)))
  }
  return out
}

async function updateMetadata(ids: number[], rawPatch: MetadataPatch): Promise<{ updated: number; fileErrors: string[] }> {
  const patch = sanitizePatch(rawPatch)
  const sets: string[] = []
  const values: (string | number | null)[] = []
  for (const [key, col] of Object.entries({ ...TEXT_FIELDS, ...NUM_FIELDS })) {
    if (key in patch) {
      sets.push(`${col} = ?`)
      values.push((patch as Record<string, string | number | null>)[key])
    }
  }
  if (!sets.length) return { updated: 0, fileErrors: [] }
  db().tx(() => {
    for (const id of ids) db().run(`UPDATE tracks SET ${sets.join(', ')}, meta_edited = 1 WHERE id = ?`, ...values, id)
  })
  const fileErrors: string[] = []
  if (settings().library.writeTagsToFiles) {
    for (const id of ids) {
      const path = trackPath(id)
      if (!path) continue
      try {
        await writeTags(path, patch)
        const st = await fs.stat(path)
        db().run('UPDATE tracks SET file_size = ?, file_mtime = ? WHERE id = ?', st.size, Math.round(st.mtimeMs), id)
      } catch (err) {
        fileErrors.push(`${path.split(/[\\/]/).pop()}: ${(err as Error).message}`)
      }
    }
  }
  emitTracks(ids)
  return { updated: ids.length, fileErrors }
}

async function setArtwork(ids: number[], imagePath: string | null): Promise<void> {
  if (imagePath) {
    const artId = await storeArtworkFromFile(imagePath)
    if (!artId) throw new Error('That image could not be read. Use a JPEG or PNG file.')
    db().tx(() => {
      for (const id of ids) db().run('UPDATE tracks SET artwork_id = ?, artwork_custom = 1 WHERE id = ?', artId, id)
    })
  } else {
    // Revert to the artwork embedded in the file (or the folder image).
    clearFolderArtworkCache()
    for (const id of ids) {
      const path = trackPath(id)
      if (!path) continue
      let artId: string | null = null
      try {
        const media = await readMedia(path)
        if (media.picture) artId = await storeArtwork(media.picture.data)
        if (!artId) {
          const folderImg = await findFolderArtwork(path)
          if (folderImg) artId = await storeArtworkFromFile(folderImg)
        }
      } catch {
        artId = null
      }
      db().run('UPDATE tracks SET artwork_id = ?, artwork_custom = 0 WHERE id = ?', artId, id)
    }
  }
  emitTracks(ids)
}

async function fetchArtworkOnline(ids: number[]): Promise<{ found: number; searched: number }> {
  const groups = new Map<string, Track[]>()
  for (const t of tracksByIds(ids)) {
    const artist = t.albumArtist || t.artist
    if (!artist || !t.album) continue
    const key = `${artist.toLowerCase()}\u0000${t.album.toLowerCase()}`
    const list = groups.get(key) ?? []
    list.push(t)
    groups.set(key, list)
  }
  let found = 0
  const changed: number[] = []
  for (const list of groups.values()) {
    const t = list[0]
    try {
      const data = await fetchCoverArt(t.albumArtist || t.artist, t.album)
      if (!data) continue
      const artId = await storeArtwork(data)
      if (!artId) continue
      found++
      for (const tr of list) {
        db().run('UPDATE tracks SET artwork_id = ?, artwork_custom = 1 WHERE id = ?', artId, tr.id)
        changed.push(tr.id)
      }
    } catch (err) {
      console.warn('[artwork] online lookup failed', (err as Error).message)
    }
  }
  emitTracks(changed)
  return { found, searched: groups.size }
}

/** Background: fill in artwork for albums that have none (only when the user enabled it). */
export async function autoFetchMissingArtwork(): Promise<void> {
  if (!settings().library.fetchArtworkOnline) return
  const rows = db().all<{ id: number }>(
    `SELECT MIN(id) AS id FROM tracks WHERE artwork_id IS NULL AND album <> '' AND deleted_at IS NULL AND missing = 0
     GROUP BY lower(CASE WHEN album_artist <> '' THEN album_artist ELSE artist END), lower(album) LIMIT 200`
  )
  for (const r of rows) {
    if (!settings().library.fetchArtworkOnline) return
    const t = trackById(r.id)
    if (!t) continue
    const siblings = db().all<{ id: number }>(
      `SELECT id FROM tracks WHERE artwork_id IS NULL AND lower(album) = lower(?) AND
        lower(CASE WHEN album_artist <> '' THEN album_artist ELSE artist END) = lower(?)`,
      t.album,
      t.albumArtist || t.artist
    )
    await fetchArtworkOnline(siblings.map((s) => s.id)).catch(() => undefined)
  }
}

function findDuplicates(): DuplicateGroup[] {
  const tracks = allTracks().filter((t) => t.deletedAt === null)
  const groups: DuplicateGroup[] = []
  const inIdentical = new Set<number>()
  const rows = db().all<{ quick_hash: string; ids: string }>(
    `SELECT quick_hash, group_concat(id) AS ids FROM tracks WHERE quick_hash IS NOT NULL AND deleted_at IS NULL
     GROUP BY quick_hash HAVING COUNT(*) > 1`
  )
  for (const r of rows) {
    const ids = r.ids.split(',').map(Number)
    ids.forEach((id) => inIdentical.add(id))
    groups.push({ key: `hash:${r.quick_hash}`, reason: 'identical-file', trackIds: ids })
  }
  const norm = (s: string) =>
    s
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/\s*[([](official|audio|video|lyrics?|hd|hq|remaster(ed)?( \d{4})?|explicit)[^)\]]*[)\]]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
  const byKey = new Map<string, Track[]>()
  for (const t of tracks) {
    if (!t.artist) continue
    const key = `${norm(t.artist)}|${norm(t.title)}`
    const list = byKey.get(key) ?? []
    list.push(t)
    byKey.set(key, list)
  }
  for (const [key, list] of byKey) {
    if (list.length < 2) continue
    list.sort((a, b) => a.durationMs - b.durationMs)
    // Cluster by duration (within 3 s) so different versions (live, extended) aren't flagged.
    let cluster: Track[] = [list[0]]
    const flushCluster = () => {
      const ids = cluster.map((t) => t.id)
      if (ids.length > 1 && !ids.every((id) => inIdentical.has(id))) {
        groups.push({ key: `song:${key}:${ids[0]}`, reason: 'same-song', trackIds: ids })
      }
    }
    for (let i = 1; i < list.length; i++) {
      const prev = cluster[cluster.length - 1]
      if (list[i].durationMs === 0 || prev.durationMs === 0 || Math.abs(list[i].durationMs - prev.durationMs) <= 3000) cluster.push(list[i])
      else {
        flushCluster()
        cluster = [list[i]]
      }
    }
    flushCluster()
  }
  return groups
}

async function purgeTracks(ids: number[], trashFiles: boolean): Promise<{ purged: number; trashErrors: string[] }> {
  const trashErrors: string[] = []
  const rows = db().all<{ id: number; path: string; folder_id: number | null }>(
    `SELECT id, path, folder_id FROM tracks WHERE id IN (${inClause(ids)})`,
    ...ids
  )
  const removed: number[] = []
  for (const r of rows) {
    let trashed = false
    if (trashFiles) {
      try {
        await shell.trashItem(r.path)
        trashed = true
      } catch (err) {
        trashErrors.push(`${r.path.split(/[\\/]/).pop()}: ${(err as Error).message}`)
      }
    }
    db().tx(() => {
      if (!trashed && r.folder_id !== null) {
        db().run('INSERT OR REPLACE INTO excluded_paths(path, excluded_at) VALUES(?, ?)', r.path, Date.now())
      }
      db().run('DELETE FROM tracks WHERE id = ?', r.id)
    })
    removed.push(r.id)
  }
  if (removed.length) {
    broadcast('library.changed', { upserted: [], removed })
  }
  return { purged: removed.length, trashErrors }
}

/** Permanently removes tracks that have been in "Recently deleted" longer than the retention period. */
export async function purgeExpiredDeletions(): Promise<void> {
  const days = settings().privacy.purgeDeletedAfterDays
  const cutoff = Date.now() - days * 86400000
  const rows = db().all<{ id: number }>('SELECT id FROM tracks WHERE deleted_at IS NOT NULL AND deleted_at < ?', cutoff)
  if (rows.length) await purgeTracks(rows.map((r) => r.id), false)
}

export function registerLibraryIpc(): void {
  handle('library.getTracks', () => allTracks())
  handle('library.getFolders', () => folders())
  handle('library.addFolder', async (path) => {
    const p = normalizePath(path)
    const st = await fs.stat(p).catch(() => null)
    if (!st?.isDirectory()) throw new Error('That folder does not exist.')
    const exists = db().get<{ id: number }>('SELECT id FROM library_folders WHERE path = ?', p)
    if (!exists) db().run('INSERT INTO library_folders(path, added_at) VALUES(?, ?)', p, Date.now())
    startWatching()
    void scanner.scanAll()
    return folders().find((f) => f.path.toLowerCase() === p.toLowerCase()) ?? null
  })
  handle('library.removeFolder', (id, removeTracks) => {
    let removed: number[] = []
    db().tx(() => {
      if (removeTracks) {
        removed = db().all<{ id: number }>('SELECT id FROM tracks WHERE folder_id = ?', id).map((r) => r.id)
        db().run('DELETE FROM tracks WHERE folder_id = ?', id)
      }
      db().run('DELETE FROM library_folders WHERE id = ?', id)
    })
    startWatching()
    broadcast('library.changed', { upserted: [], removed, reset: !removeTracks })
  })
  handle('library.rescan', () => {
    clearFolderArtworkCache()
    void scanner.scanAll()
  })
  handle('library.scanStatus', () => scanner.progress)
  handle('library.updateMetadata', (ids, patch) => updateMetadata(ids, patch))
  handle('library.setFavorite', (ids, favorite) => {
    db().tx(() => {
      for (const id of ids) db().run('UPDATE tracks SET favorite = ? WHERE id = ?', favorite, id)
    })
    emitTracks(ids)
  })
  handle('library.setArtwork', (ids, imagePath) => setArtwork(ids, imagePath))
  handle('library.fetchArtworkOnline', (ids) => fetchArtworkOnline(ids))
  handle('library.deleteTracks', (ids) => {
    const now = Date.now()
    db().tx(() => {
      for (const id of ids) db().run('UPDATE tracks SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL', now, id)
    })
    emitTracks(ids)
  })
  handle('library.restoreTracks', (ids) => {
    db().tx(() => {
      for (const id of ids) db().run('UPDATE tracks SET deleted_at = NULL WHERE id = ?', id)
    })
    emitTracks(ids)
  })
  handle('library.purgeTracks', (ids, trashFiles) => purgeTracks(ids, trashFiles))
  handle('library.findDuplicates', () => findDuplicates())
  handle('library.checkMissing', () => checkMissing())
  handle('library.relocateTrack', async (id, newPath) => {
    const p = normalizePath(newPath)
    const st = await fs.stat(p).catch(() => null)
    if (!st?.isFile()) throw new Error('That file does not exist.')
    const other = db().get<{ id: number }>('SELECT id FROM tracks WHERE path = ? AND id <> ?', p, id)
    if (other) throw new Error('That file is already in your library as another track.')
    db().run('UPDATE tracks SET path = ?, missing = 0, file_mtime = 0 WHERE id = ?', p, id)
    db().run('DELETE FROM excluded_paths WHERE path = ?', p)
    await addOrUpdateFile(p, { explicit: true })
    analysisQueue.enqueue([id], false)
    emitTracks([id])
    return trackById(id)
  })
  handle('library.reportDuration', (id, durationMs) => {
    if (!Number.isFinite(durationMs) || durationMs <= 0) return
    const row = db().get<{ duration_ms: number }>('SELECT duration_ms FROM tracks WHERE id = ?', id)
    if (row && Math.abs(row.duration_ms - durationMs) > 1500) {
      db().run('UPDATE tracks SET duration_ms = ? WHERE id = ?', Math.round(durationMs), id)
      emitTracks([id])
    }
  })
  handle('library.getLyrics', (id) => getLyrics(id))
  handle('library.saveLyrics', (id, text) => saveLyrics(id, text, 'user'))
  handle('library.searchLyricsOnline', (id) => searchLyricsOnline(id))
  handle('library.readLyricsFile', async (path) => {
    const ext = extname(path).toLowerCase()
    if (ext !== '.lrc' && ext !== '.txt') throw new Error('Only .lrc and .txt lyrics files can be opened.')
    const st = await fs.stat(path)
    if (!st.isFile() || st.size > 512 * 1024) throw new Error('This file is too large to be a lyrics file.')
    const buf = await fs.readFile(path)
    // UTF-8 with BOM stripped; fall back to Latin-1 for legacy files with invalid UTF-8.
    const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(buf).replace(/^\uFEFF/, '')
    return utf8.includes('\uFFFD') ? new TextDecoder('latin1').decode(buf) : utf8
  })
  handle('library.revealInFolder', (id) => {
    const p = trackPath(id)
    if (p) shell.showItemInFolder(p)
  })
  handle('library.analyze', (ids, priority) => {
    if (priority) {
      const pending = db()
        .all<{ id: number }>(`SELECT id FROM tracks WHERE analyzed_at IS NULL AND id IN (${inClause(ids)})`, ...ids)
        .map((r) => r.id)
      analysisQueue.enqueue(pending, true)
    } else {
      resetAnalysis(ids)
      emitTracks(ids)
      analysisQueue.enqueue(ids, false)
    }
  })
  handle('library.reanalyzeAll', () => {
    resetAnalysis('all')
    broadcast('library.changed', { upserted: allTracks(), removed: [] })
    analysisQueue.enqueueUnanalysed()
  })
  handle('library.analysisStatus', () => analysisQueue.status())
  handle('library.getContour', (id) => getContour(id))

  /* ───────── volume profiles ───────── */
  handle('volumes.getPlaylistProfile', (playlistId) => {
    const out: Record<number, number> = {}
    for (const r of db().all<{ track_id: number; volume: number }>(
      'SELECT track_id, volume FROM playlist_track_volumes WHERE playlist_id = ?',
      playlistId
    ))
      out[r.track_id] = r.volume
    return out
  })
  handle('volumes.setPlaylistTrack', (playlistId, trackId, volume) => {
    if (volume === null) {
      db().run('DELETE FROM playlist_track_volumes WHERE playlist_id = ? AND track_id = ?', playlistId, trackId)
    } else {
      const v = Math.min(1, Math.max(0, Number(volume)))
      if (!Number.isFinite(v)) throw new Error('Invalid volume')
      db().run(
        `INSERT INTO playlist_track_volumes(playlist_id, track_id, volume, updated_at) VALUES(?, ?, ?, ?)
         ON CONFLICT(playlist_id, track_id) DO UPDATE SET volume = excluded.volume, updated_at = excluded.updated_at`,
        playlistId,
        trackId,
        v,
        Date.now()
      )
    }
    broadcast('volumes.changed', { playlistId, trackIds: [trackId] })
  })
  handle('volumes.setTrack', (trackIds, volume) => {
    const v = volume === null ? null : Math.min(1, Math.max(0, Number(volume)))
    if (v !== null && !Number.isFinite(v)) throw new Error('Invalid volume')
    db().tx(() => {
      for (const id of trackIds) db().run('UPDATE tracks SET volume = ? WHERE id = ?', v, id)
    })
    emitTracks(trackIds)
    broadcast('volumes.changed', { playlistId: null, trackIds })
  })
  handle('volumes.resetPlaylistProfile', (playlistId) => {
    const ids = db()
      .all<{ track_id: number }>('SELECT track_id FROM playlist_track_volumes WHERE playlist_id = ?', playlistId)
      .map((r) => r.track_id)
    db().run('DELETE FROM playlist_track_volumes WHERE playlist_id = ?', playlistId)
    broadcast('volumes.changed', { playlistId, trackIds: ids })
  })
}
