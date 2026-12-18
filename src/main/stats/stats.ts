/**
 * Statistics engine. Every number comes from real playback events:
 *  - the renderer reports, per play, the TOTAL wall-clock time actually heard (paused/buffering time excluded);
 *  - the main process only accepts the increase since the last report, capped by the real time that has passed,
 *    so repeated or out-of-order reports can never count twice;
 *  - listening time is bucketed into local (day, hour) cells as it happens.
 */
import { evaluateSmart } from '@shared/smart'
import type {
  BeginPlayRequest,
  PlayHistoryItem,
  PlaylistStats,
  PlaylistStatsRow,
  RankedItem,
  StatsDashboard,
  UpdatePlayRequest
} from '@shared/types'
import { db } from '../db/database'
import { broadcast, handle } from '../ipc'
import { settings } from '../settings'
import { allTracks, tracksByIds } from '../library/repo'
import { getPlaylist } from '../playlists/playlists'

const SESSION_GAP_MS = 30 * 60 * 1000
const MIN_SESSION_MS = 30_000
const COUNT_THRESHOLD_MS = 30_000

export function localDay(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Play counts after min(30 s, half the track) of real listening. */
export function countThreshold(durationMs: number): number {
  return durationMs > 0 ? Math.min(COUNT_THRESHOLD_MS, Math.max(1000, durationMs * 0.5)) : COUNT_THRESHOLD_MS
}

/** Adds `ms` of listening that ended at `end`, split across the local hours it actually covered. */
function addToHours(end: number, ms: number): void {
  let remaining = ms
  let cursor = end
  while (remaining > 0) {
    const last = cursor - 1 // last millisecond still to be attributed
    const d = new Date(last)
    const hourStart = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()).getTime()
    const inThisHour = Math.min(remaining, cursor - hourStart) // always ≥ 1
    db().run(
      `INSERT INTO listening_hours(day, hour, listened_ms) VALUES(?, ?, ?)
       ON CONFLICT(day, hour) DO UPDATE SET listened_ms = listened_ms + excluded.listened_ms`,
      localDay(last),
      d.getHours(),
      inThisHour
    )
    remaining -= inThisHour
    cursor = hourStart
  }
}

export function beginPlay(req: BeginPlayRequest): number | null {
  if (!settings().privacy.recordHistory) return null
  const track = db().get<{ title: string; artist: string; album: string; genre: string }>(
    'SELECT title, artist, album, genre FROM tracks WHERE id = ?',
    req.trackId
  )
  if (!track) return null
  const now = Date.now()
  return db().tx(() => {
    const last = db().get<{ id: number; last_active_at: number }>(
      'SELECT id, last_active_at FROM listening_sessions ORDER BY last_active_at DESC LIMIT 1'
    )
    const sessionId =
      last && now - last.last_active_at <= SESSION_GAP_MS
        ? last.id
        : db().run('INSERT INTO listening_sessions(started_at, last_active_at) VALUES(?, ?)', now, now).lastId
    let playlistSessionId: number | null = null
    const playlistId = req.playlistId !== null && db().get('SELECT 1 AS x FROM playlists WHERE id = ?', req.playlistId) ? req.playlistId : null
    if (playlistId !== null) {
      const lastPlay = db().get<{ playlist_session_id: number | null; playlist_id: number | null; last_update_at: number }>(
        'SELECT playlist_session_id, playlist_id, last_update_at FROM plays ORDER BY id DESC LIMIT 1'
      )
      if (
        lastPlay &&
        lastPlay.playlist_id === playlistId &&
        lastPlay.playlist_session_id !== null &&
        now - lastPlay.last_update_at <= SESSION_GAP_MS
      ) {
        playlistSessionId = lastPlay.playlist_session_id
      } else {
        playlistSessionId = db().run(
          'INSERT INTO playlist_sessions(playlist_id, started_at, last_active_at) VALUES(?, ?, ?)',
          playlistId,
          now,
          now
        ).lastId
      }
      db().run('UPDATE playlist_sessions SET plays = plays + 1, last_active_at = ? WHERE id = ?', now, playlistSessionId)
    }
    db().run('UPDATE listening_sessions SET plays = plays + 1, last_active_at = ? WHERE id = ?', now, sessionId)
    return db().run(
      `INSERT INTO plays(track_id, playlist_id, session_id, playlist_session_id, started_at, last_update_at, duration_ms, title, artist, album, genre)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      req.trackId,
      playlistId,
      sessionId,
      playlistSessionId,
      now,
      now,
      Math.max(0, Math.round(req.durationMs || 0)),
      track.title,
      track.artist,
      track.album,
      track.genre
    ).lastId
  })
}

interface PlayRow {
  id: number
  track_id: number | null
  session_id: number | null
  playlist_session_id: number | null
  last_update_at: number
  listened_ms: number
  duration_ms: number
  counted: number
  finalized: number
}

export function updatePlay(req: UpdatePlayRequest, now = Date.now()): void {
  const row = db().get<PlayRow>(
    'SELECT id, track_id, session_id, playlist_session_id, last_update_at, listened_ms, duration_ms, counted, finalized FROM plays WHERE id = ?',
    req.playId
  )
  if (!row || row.finalized) return
  const reported = Math.max(0, Math.floor(Number(req.listenedMs) || 0))
  let delta = reported - row.listened_ms
  const possible = Math.max(0, now - row.last_update_at) + 3000
  if (delta > possible) delta = possible
  let countedNow = false
  db().tx(() => {
    if (delta > 0) {
      const total = row.listened_ms + delta
      db().run('UPDATE plays SET listened_ms = ?, last_update_at = ? WHERE id = ?', total, now, row.id)
      addToHours(now, delta)
      if (row.track_id !== null) db().run('UPDATE tracks SET listened_ms = listened_ms + ? WHERE id = ?', delta, row.track_id)
      if (row.session_id !== null)
        db().run('UPDATE listening_sessions SET listened_ms = listened_ms + ?, last_active_at = ? WHERE id = ?', delta, now, row.session_id)
      if (row.playlist_session_id !== null)
        db().run(
          'UPDATE playlist_sessions SET listened_ms = listened_ms + ?, last_active_at = ? WHERE id = ?',
          delta,
          now,
          row.playlist_session_id
        )
      if (!row.counted && total >= countThreshold(row.duration_ms)) {
        db().run('UPDATE plays SET counted = 1 WHERE id = ?', row.id)
        if (row.track_id !== null)
          db().run('UPDATE tracks SET play_count = play_count + 1, last_played_at = ? WHERE id = ?', now, row.track_id)
        countedNow = true
      }
    } else {
      db().run('UPDATE plays SET last_update_at = ? WHERE id = ?', now, row.id)
    }
    if (req.final) {
      const wasCounted = row.counted === 1 || countedNow
      db().run(
        'UPDATE plays SET completed = ?, skipped = ?, finalized = 1 WHERE id = ?',
        req.final.completed,
        req.final.skipped && !wasCounted,
        row.id
      )
      if (req.final.skipped && !wasCounted && row.track_id !== null) {
        db().run('UPDATE tracks SET skip_count = skip_count + 1 WHERE id = ?', row.track_id)
      }
    }
  })
  if ((countedNow || req.final) && row.track_id !== null) {
    broadcast('library.changed', { upserted: tracksByIds([row.track_id]), removed: [] })
  }
  if (countedNow || req.final) broadcast('stats.changed', { reason: 'play' })
}

/* ───────────────────────────── Queries ───────────────────────────── */

function sum(sql: string, ...params: (string | number)[]): number {
  return db().get<{ v: number | null }>(sql, ...params)?.v ?? 0
}

function startOfWeek(now: Date): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const dow = (d.getDay() + 6) % 7 // Monday = 0
  d.setDate(d.getDate() - dow)
  return d
}

function dayToDate(day: string): Date {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d)
}

function streaks(days: string[], today: string): { current: number; longest: number; lastDay: string | null } {
  if (!days.length) return { current: 0, longest: 0, lastDay: null }
  const sorted = [...days].sort()
  let longest = 1
  let run = 1
  for (let i = 1; i < sorted.length; i++) {
    const diff = Math.round((dayToDate(sorted[i]).getTime() - dayToDate(sorted[i - 1]).getTime()) / 86400000)
    run = diff === 1 ? run + 1 : 1
    longest = Math.max(longest, run)
  }
  const set = new Set(sorted)
  const cursor = dayToDate(today)
  if (!set.has(today)) cursor.setDate(cursor.getDate() - 1) // a streak survives until the end of today
  let current = 0
  while (set.has(localDay(cursor.getTime()))) {
    current++
    cursor.setDate(cursor.getDate() - 1)
  }
  return { current, longest, lastDay: sorted[sorted.length - 1] }
}

function ranked(sql: string, ...params: (string | number)[]): RankedItem[] {
  return db()
    .all<{ key: string; label: string; sublabel: string | null; track_id: number | null; artwork_id: string | null; plays: number; listened: number }>(
      sql,
      ...params
    )
    .map((r) => ({
      key: String(r.key),
      label: r.label || '',
      sublabel: r.sublabel ?? undefined,
      trackId: r.track_id ?? undefined,
      artworkId: r.artwork_id ?? null,
      plays: r.plays,
      listenedMs: r.listened
    }))
}

function historyRows(where: string, params: (string | number)[], limit: number): PlayHistoryItem[] {
  return db()
    .all<{
      id: number
      track_id: number | null
      title: string
      artist: string
      album: string
      artwork_id: string | null
      playlist_id: number | null
      playlist_name: string | null
      started_at: number
      listened_ms: number
      completed: number
      counted: number
    }>(
      `SELECT p.id, p.track_id, COALESCE(t.title, p.title) AS title, COALESCE(t.artist, p.artist) AS artist,
         COALESCE(t.album, p.album) AS album, t.artwork_id, p.playlist_id, pl.name AS playlist_name, p.started_at,
         p.listened_ms, p.completed, p.counted
       FROM plays p LEFT JOIN tracks t ON t.id = p.track_id LEFT JOIN playlists pl ON pl.id = p.playlist_id
       WHERE (p.counted = 1 OR p.listened_ms >= 10000) ${where}
       ORDER BY p.id DESC LIMIT ?`,
      ...params,
      limit
    )
    .map((r) => ({
      playId: r.id,
      trackId: r.track_id,
      title: r.title,
      artist: r.artist,
      album: r.album,
      artworkId: r.artwork_id,
      playlistId: r.playlist_id,
      playlistName: r.playlist_name,
      startedAt: r.started_at,
      listenedMs: r.listened_ms,
      completed: r.completed === 1,
      counted: r.counted === 1
    }))
}

function playlistRows(): PlaylistStatsRow[] {
  return db()
    .all<{ id: number; name: string; listened: number; sessions: number; avg_session: number | null; plays: number }>(
      `SELECT pl.id, pl.name,
         COALESCE((SELECT SUM(listened_ms) FROM plays WHERE playlist_id = pl.id), 0) AS listened,
         (SELECT COUNT(*) FROM playlist_sessions WHERE playlist_id = pl.id AND listened_ms >= ${MIN_SESSION_MS}) AS sessions,
         (SELECT AVG(listened_ms) FROM playlist_sessions WHERE playlist_id = pl.id AND listened_ms >= ${MIN_SESSION_MS}) AS avg_session,
         (SELECT COUNT(*) FROM plays WHERE playlist_id = pl.id AND counted = 1) AS plays
       FROM playlists pl`
    )
    .filter((r) => r.listened > 0)
    .sort((a, b) => b.listened - a.listened)
    .map((r) => ({
      playlistId: r.id,
      name: r.name,
      listenedMs: r.listened,
      sessions: r.sessions,
      avgSessionMs: Math.round(r.avg_session ?? 0),
      plays: r.plays
    }))
}

export function dashboard(now = Date.now()): StatsDashboard {
  const today = localDay(now)
  const nowDate = new Date(now)
  const weekStart = localDay(startOfWeek(nowDate).getTime())
  const monthStart = `${today.slice(0, 7)}-01`
  const yearStart = `${today.slice(0, 4)}-01-01`

  const byHour = new Array<number>(24).fill(0)
  for (const r of db().all<{ hour: number; ms: number }>('SELECT hour, SUM(listened_ms) AS ms FROM listening_hours GROUP BY hour'))
    byHour[r.hour] = r.ms

  const dayRows = db().all<{ day: string; ms: number }>('SELECT day, SUM(listened_ms) AS ms FROM listening_hours GROUP BY day ORDER BY day')
  const byWeekday = new Array<number>(7).fill(0)
  for (const r of dayRows) byWeekday[(dayToDate(r.day).getDay() + 6) % 7] += r.ms

  const monthly: { month: string; ms: number }[] = []
  const monthMap = new Map<string, number>()
  for (const r of dayRows) monthMap.set(r.day.slice(0, 7), (monthMap.get(r.day.slice(0, 7)) ?? 0) + r.ms)
  for (let i = 11; i >= 0; i--) {
    const d = new Date(nowDate.getFullYear(), nowDate.getMonth() - i, 1)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    monthly.push({ month: key, ms: monthMap.get(key) ?? 0 })
  }

  const calStart = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate() - 370)
  const calStartDay = localDay(calStart.getTime())
  const calendar = dayRows.filter((r) => r.day >= calStartDay)

  const ARTIST = "COALESCE(t.artist, p.artist)"
  const topTracks = ranked(
    `SELECT p.track_id AS key, COALESCE(t.title, MAX(p.title)) AS label, COALESCE(t.artist, MAX(p.artist)) AS sublabel,
       p.track_id, t.artwork_id, SUM(p.counted) AS plays, SUM(p.listened_ms) AS listened
     FROM plays p JOIN tracks t ON t.id = p.track_id
     GROUP BY p.track_id HAVING plays > 0 ORDER BY plays DESC, listened DESC LIMIT 10`
  )
  const topArtists = ranked(
    `SELECT lower(${ARTIST}) AS key, MAX(${ARTIST}) AS label, NULL AS sublabel, NULL AS track_id, MAX(t.artwork_id) AS artwork_id,
       SUM(p.counted) AS plays, SUM(p.listened_ms) AS listened
     FROM plays p LEFT JOIN tracks t ON t.id = p.track_id
     WHERE ${ARTIST} <> '' GROUP BY lower(${ARTIST}) HAVING listened > 0 ORDER BY listened DESC LIMIT 10`
  )
  const topAlbums = ranked(
    `SELECT lower(COALESCE(t.album, p.album)) || char(0) || lower(${ARTIST}) AS key, MAX(COALESCE(t.album, p.album)) AS label,
       MAX(CASE WHEN t.album_artist <> '' THEN t.album_artist ELSE ${ARTIST} END) AS sublabel, NULL AS track_id,
       MAX(t.artwork_id) AS artwork_id, SUM(p.counted) AS plays, SUM(p.listened_ms) AS listened
     FROM plays p LEFT JOIN tracks t ON t.id = p.track_id
     WHERE COALESCE(t.album, p.album) <> '' GROUP BY key HAVING listened > 0 ORDER BY listened DESC LIMIT 10`
  )
  const topGenres = ranked(
    `SELECT lower(COALESCE(t.genre, p.genre)) AS key, MAX(COALESCE(t.genre, p.genre)) AS label, NULL AS sublabel, NULL AS track_id,
       NULL AS artwork_id, SUM(p.counted) AS plays, SUM(p.listened_ms) AS listened
     FROM plays p LEFT JOIN tracks t ON t.id = p.track_id
     WHERE COALESCE(t.genre, p.genre) <> '' GROUP BY key HAVING listened > 0 ORDER BY listened DESC LIMIT 10`
  )

  const activeDays = dayRows.filter((r) => r.ms >= 60_000).map((r) => r.day)

  return {
    generatedAt: now,
    totals: {
      listenedMs: sum('SELECT SUM(listened_ms) AS v FROM listening_hours'),
      tracks: sum('SELECT COUNT(*) AS v FROM tracks WHERE deleted_at IS NULL'),
      playlists: sum('SELECT COUNT(*) AS v FROM playlists'),
      sessions: sum(`SELECT COUNT(*) AS v FROM listening_sessions WHERE listened_ms >= ${MIN_SESSION_MS}`),
      plays: sum('SELECT COUNT(*) AS v FROM plays WHERE counted = 1'),
      artists: sum("SELECT COUNT(DISTINCT lower(artist)) AS v FROM tracks WHERE deleted_at IS NULL AND artist <> ''"),
      avgSessionMs: Math.round(sum(`SELECT AVG(listened_ms) AS v FROM listening_sessions WHERE listened_ms >= ${MIN_SESSION_MS}`))
    },
    periods: {
      todayMs: sum('SELECT SUM(listened_ms) AS v FROM listening_hours WHERE day = ?', today),
      weekMs: sum('SELECT SUM(listened_ms) AS v FROM listening_hours WHERE day >= ?', weekStart),
      monthMs: sum('SELECT SUM(listened_ms) AS v FROM listening_hours WHERE day >= ?', monthStart),
      yearMs: sum('SELECT SUM(listened_ms) AS v FROM listening_hours WHERE day >= ?', yearStart)
    },
    streak: streaks(activeDays, today),
    byHour,
    byWeekday,
    monthly,
    calendar,
    topTracks,
    topArtists,
    topAlbums,
    topGenres,
    recent: historyRows('', [], 12),
    playlists: playlistRows()
  }
}

export function playlistStats(playlistId: number): PlaylistStats {
  const row = playlistRows().find((r) => r.playlistId === playlistId)
  const detail = getPlaylist(playlistId)
  let trackIds: number[] = detail ? [...new Set(detail.entries.map((e) => e.trackId))] : []
  if (detail?.kind === 'smart' && detail.rules) trackIds = evaluateSmart(allTracks(), detail.rules).map((t) => t.id)
  const perTrack = new Map<number, { plays: number; listened: number }>()
  for (const r of db().all<{ track_id: number; plays: number; listened: number }>(
    'SELECT track_id, SUM(counted) AS plays, SUM(listened_ms) AS listened FROM plays WHERE playlist_id = ? AND track_id IS NOT NULL GROUP BY track_id',
    playlistId
  ))
    perTrack.set(r.track_id, { plays: r.plays, listened: r.listened })
  const tracks: RankedItem[] = tracksByIds(trackIds)
    .filter((t) => t.deletedAt === null)
    .map((t) => {
      const s = perTrack.get(t.id) ?? { plays: 0, listened: 0 }
      return { key: String(t.id), label: t.title, sublabel: t.artist, trackId: t.id, artworkId: t.artworkId, plays: s.plays, listenedMs: s.listened }
    })
    .sort((a, b) => b.plays - a.plays || b.listenedMs - a.listenedMs)
  const history = db()
    .all<{ id: number; started_at: number; last_active_at: number; listened_ms: number; plays: number }>(
      `SELECT id, started_at, last_active_at, listened_ms, plays FROM playlist_sessions
       WHERE playlist_id = ? AND listened_ms >= ${MIN_SESSION_MS} ORDER BY started_at DESC LIMIT 50`,
      playlistId
    )
    .map((h) => ({ sessionId: h.id, startedAt: h.started_at, endedAt: h.last_active_at, listenedMs: h.listened_ms, tracks: h.plays }))
  const mostPlayed = tracks.length && tracks[0].plays > 0 ? tracks[0] : null
  const leastPlayed = tracks.length > 1 ? tracks[tracks.length - 1] : null
  return {
    playlistId,
    listenedMs: row?.listenedMs ?? 0,
    sessions: row?.sessions ?? 0,
    avgSessionMs: row?.avgSessionMs ?? 0,
    plays: row?.plays ?? 0,
    mostPlayed,
    leastPlayed: leastPlayed && leastPlayed !== mostPlayed ? leastPlayed : null,
    tracks,
    history
  }
}

export function resetStats(): void {
  db().tx(() => {
    db().exec(`DELETE FROM plays; DELETE FROM playlist_sessions; DELETE FROM listening_sessions; DELETE FROM listening_hours;
      UPDATE tracks SET play_count = 0, skip_count = 0, last_played_at = NULL, listened_ms = 0;`)
  })
  broadcast('library.changed', { upserted: allTracks(), removed: [] })
  broadcast('stats.changed', { reason: 'reset' })
}

export function clearHistoryBefore(ts: number): number {
  const cutoffDay = localDay(ts)
  const n = db().tx(() => {
    const r = db().run('DELETE FROM plays WHERE started_at < ?', ts)
    db().run('DELETE FROM listening_hours WHERE day < ?', cutoffDay)
    db().run('DELETE FROM playlist_sessions WHERE last_active_at < ?', ts)
    db().run('DELETE FROM listening_sessions WHERE last_active_at < ?', ts)
    return r.changes
  })
  broadcast('stats.changed', { reason: 'reset' })
  return n
}

export function registerStatsIpc(): void {
  handle('stats.beginPlay', (req) => beginPlay(req))
  handle('stats.updatePlay', (req) => updatePlay(req))
  handle('stats.dashboard', () => dashboard())
  handle('stats.playlist', (id) => playlistStats(id))
  handle('stats.history', (limit, before) =>
    historyRows(before !== null ? 'AND p.id < ?' : '', before !== null ? [before] : [], Math.min(500, Math.max(1, limit)))
  )
  handle('stats.reset', () => resetStats())
  handle('stats.clearHistoryBefore', (ts) => clearHistoryBefore(ts))
}
