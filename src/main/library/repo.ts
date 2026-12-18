import { fileNameWithoutExtension } from '@shared/formats'
import type { Track } from '@shared/types'
import { db } from '../db/database'
import type { ParsedMedia } from './metadata'

export interface TrackRow {
  id: number
  path: string
  folder_id: number | null
  file_size: number
  file_mtime: number
  title: string
  artist: string
  album: string
  album_artist: string
  genre: string
  year: number | null
  track_no: number | null
  disc_no: number | null
  duration_ms: number
  codec: string | null
  container: string | null
  sample_rate: number | null
  bit_depth: number | null
  bitrate: number | null
  channels: number | null
  lossless: number
  is_video: number
  artwork_id: string | null
  artwork_custom: number
  favorite: number
  volume: number | null
  play_count: number
  skip_count: number
  last_played_at: number | null
  listened_ms: number
  added_at: number
  missing: number
  deleted_at: number | null
  quick_hash: string | null
  loudness_lufs: number | null
  true_peak_dbtp: number | null
  loudness_range: number | null
  analyzed_at: number | null
  analysis_error: string | null
  has_contour: number
  rg_gain_db: number | null
  rg_peak: number | null
  source_url: string | null
  meta_edited: number
}

/** Every column except the (large) loudness contour, which is fetched on demand. */
export const TRACK_SELECT = `SELECT id, path, folder_id, file_size, file_mtime, title, artist, album, album_artist, genre, year,
  track_no, disc_no, duration_ms, codec, container, sample_rate, bit_depth, bitrate, channels, lossless, is_video,
  artwork_id, artwork_custom, favorite, volume, play_count, skip_count, last_played_at, listened_ms, added_at, missing,
  deleted_at, quick_hash, loudness_lufs, true_peak_dbtp, loudness_range, analyzed_at, analysis_error,
  (contour IS NOT NULL) AS has_contour, rg_gain_db, rg_peak, source_url, meta_edited FROM tracks`

export function rowToTrack(r: TrackRow): Track {
  return {
    id: r.id,
    path: r.path,
    title: r.title || fileNameWithoutExtension(r.path),
    artist: r.artist,
    album: r.album,
    albumArtist: r.album_artist,
    genre: r.genre,
    year: r.year,
    trackNo: r.track_no,
    discNo: r.disc_no,
    durationMs: r.duration_ms,
    codec: r.codec,
    container: r.container,
    sampleRate: r.sample_rate,
    bitDepth: r.bit_depth,
    bitrate: r.bitrate,
    channels: r.channels,
    lossless: r.lossless === 1,
    isVideo: r.is_video === 1,
    artworkId: r.artwork_id,
    fileSize: r.file_size,
    addedAt: r.added_at,
    favorite: r.favorite === 1,
    volume: r.volume,
    playCount: r.play_count,
    skipCount: r.skip_count,
    lastPlayedAt: r.last_played_at,
    listenedMs: r.listened_ms,
    missing: r.missing === 1,
    deletedAt: r.deleted_at,
    loudness:
      r.loudness_lufs !== null && r.true_peak_dbtp !== null
        ? { integrated: r.loudness_lufs, truePeak: r.true_peak_dbtp, range: r.loudness_range ?? 0 }
        : null,
    replayGain: r.rg_gain_db !== null ? { gainDb: r.rg_gain_db, peak: r.rg_peak } : null,
    analysisError: r.analysis_error,
    hasContour: r.has_contour === 1,
    sourceUrl: r.source_url,
    metaEdited: r.meta_edited === 1
  }
}

export function allTracks(): Track[] {
  return db().all<TrackRow>(TRACK_SELECT).map(rowToTrack)
}

export function tracksByIds(ids: number[]): Track[] {
  if (ids.length === 0) return []
  const out: Track[] = []
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500)
    const rows = db().all<TrackRow>(`${TRACK_SELECT} WHERE id IN (${chunk.map(() => '?').join(',')})`, ...chunk)
    out.push(...rows.map(rowToTrack))
  }
  return out
}

export function trackById(id: number): Track | null {
  const row = db().get<TrackRow>(`${TRACK_SELECT} WHERE id = ?`, id)
  return row ? rowToTrack(row) : null
}

export function trackRowByPath(path: string): TrackRow | undefined {
  return db().get<TrackRow>(`${TRACK_SELECT} WHERE path = ?`, path)
}

export function trackPath(id: number): string | null {
  return db().get<{ path: string }>('SELECT path FROM tracks WHERE id = ?', id)?.path ?? null
}

export interface InsertTrackInput {
  path: string
  folderId: number | null
  size: number
  mtime: number
  media: ParsedMedia
  artworkId: string | null
  quickHash: string | null
  sourceUrl?: string | null
  overrides?: Partial<Pick<ParsedMedia, 'title' | 'artist' | 'album'>>
}

export function insertTrack(input: InsertTrackInput): number {
  const m = input.media
  const o = input.overrides ?? {}
  const edited = Boolean(o.title || o.artist || o.album)
  const r = db().run(
    `INSERT INTO tracks (path, folder_id, file_size, file_mtime, title, artist, album, album_artist, genre, year, track_no,
      disc_no, duration_ms, codec, container, sample_rate, bit_depth, bitrate, channels, lossless, is_video, artwork_id,
      added_at, quick_hash, rg_gain_db, rg_peak, source_url, meta_edited)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    input.path,
    input.folderId,
    input.size,
    input.mtime,
    o.title || m.title,
    o.artist ?? m.artist,
    o.album ?? m.album,
    m.albumArtist,
    m.genre,
    m.year,
    m.trackNo,
    m.discNo,
    m.durationMs,
    m.codec,
    m.container,
    m.sampleRate,
    m.bitDepth,
    m.bitrate,
    m.channels,
    m.lossless,
    m.isVideo,
    input.artworkId,
    Date.now(),
    input.quickHash,
    m.replayGain?.gainDb ?? null,
    m.replayGain?.peak ?? null,
    input.sourceUrl ?? null,
    edited
  )
  return r.lastId
}

/** Refreshes file-derived fields after the file changed on disk. User edits (meta_edited) are kept. */
export function updateTrackFromFile(id: number, input: Omit<InsertTrackInput, 'path'>, keepTags: boolean, keepArtwork: boolean): void {
  const m = input.media
  db().run(
    `UPDATE tracks SET folder_id = COALESCE(?, folder_id), file_size = ?, file_mtime = ?, duration_ms = CASE WHEN ? > 0 THEN ? ELSE duration_ms END,
       codec = ?, container = ?, sample_rate = ?, bit_depth = ?, bitrate = ?, channels = ?, lossless = ?, is_video = ?,
       quick_hash = ?, rg_gain_db = ?, rg_peak = ?, missing = 0,
       loudness_lufs = NULL, true_peak_dbtp = NULL, loudness_range = NULL, analyzed_at = NULL, analysis_error = NULL, contour = NULL
     WHERE id = ?`,
    input.folderId,
    input.size,
    input.mtime,
    m.durationMs,
    m.durationMs,
    m.codec,
    m.container,
    m.sampleRate,
    m.bitDepth,
    m.bitrate,
    m.channels,
    m.lossless,
    m.isVideo,
    input.quickHash,
    m.replayGain?.gainDb ?? null,
    m.replayGain?.peak ?? null,
    id
  )
  if (!keepTags) {
    db().run(
      `UPDATE tracks SET title = ?, artist = ?, album = ?, album_artist = ?, genre = ?, year = ?, track_no = ?, disc_no = ? WHERE id = ?`,
      m.title,
      m.artist,
      m.album,
      m.albumArtist,
      m.genre,
      m.year,
      m.trackNo,
      m.discNo,
      id
    )
  }
  if (!keepArtwork) db().run('UPDATE tracks SET artwork_id = ? WHERE id = ?', input.artworkId, id)
}

export function inClause(ids: number[]): string {
  return ids.map(() => '?').join(',')
}
