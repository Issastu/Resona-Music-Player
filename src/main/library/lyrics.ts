import { net } from 'electron'
import { promises as fs } from 'node:fs'
import type { Lyrics } from '@shared/types'
import { db } from '../db/database'
import { trackById } from './repo'

const LRC_LINE = /^\s*\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?]/m

export function isSyncedText(text: string): boolean {
  return LRC_LINE.test(text)
}

function sidecarCandidates(path: string): string[] {
  const dot = path.lastIndexOf('.')
  const base = dot > 0 ? path.slice(0, dot) : path
  return [`${base}.lrc`, `${base}.LRC`, `${base}.txt`]
}

export async function getLyrics(trackId: number): Promise<Lyrics | null> {
  const row = db().get<{ text: string; synced: number; source: Lyrics['source'] }>(
    'SELECT text, synced, source FROM lyrics WHERE track_id = ?',
    trackId
  )
  if (row) return { trackId, text: row.text, synced: row.synced === 1, source: row.source }
  const track = trackById(trackId)
  if (!track) return null
  for (const file of sidecarCandidates(track.path)) {
    try {
      const text = (await fs.readFile(file, 'utf8')).replace(/^﻿/, '').trim()
      if (text) return { trackId, text, synced: isSyncedText(text), source: 'sidecar' }
    } catch {
      /* not there */
    }
  }
  return null
}

export function saveLyrics(trackId: number, text: string, source: Lyrics['source'] = 'user'): Lyrics | null {
  const clean = text.replace(/\r\n/g, '\n').trim()
  if (!clean) {
    db().run('DELETE FROM lyrics WHERE track_id = ?', trackId)
    return null
  }
  const synced = isSyncedText(clean)
  db().run(
    `INSERT INTO lyrics(track_id, text, synced, source, updated_at) VALUES(?, ?, ?, ?, ?)
     ON CONFLICT(track_id) DO UPDATE SET text = excluded.text, synced = excluded.synced, source = excluded.source, updated_at = excluded.updated_at`,
    trackId,
    clean,
    synced,
    source,
    Date.now()
  )
  return { trackId, text: clean, synced, source }
}

interface LrclibRecord {
  trackName?: string
  artistName?: string
  duration?: number
  instrumental?: boolean
  plainLyrics?: string | null
  syncedLyrics?: string | null
}

const UA = 'Resona/1.0.1 (desktop music player)'

/** LRCLIB (lrclib.net) is a free, open lyrics database. Only called when the user asks. */
export async function searchLyricsOnline(trackId: number): Promise<Lyrics | null> {
  const track = trackById(trackId)
  if (!track) return null
  if (!track.artist || !track.title) throw new Error('This track needs an artist and a title to search for lyrics.')
  const params = new URLSearchParams({ track_name: track.title, artist_name: track.artist })
  if (track.album) params.set('album_name', track.album)
  if (track.durationMs > 0) params.set('duration', String(Math.round(track.durationMs / 1000)))
  let record: LrclibRecord | null = null
  const res = await net.fetch(`https://lrclib.net/api/get?${params}`, { headers: { 'User-Agent': UA } })
  if (res.ok) {
    record = (await res.json()) as LrclibRecord
  } else if (res.status === 404) {
    const search = new URLSearchParams({ track_name: track.title, artist_name: track.artist })
    const sres = await net.fetch(`https://lrclib.net/api/search?${search}`, { headers: { 'User-Agent': UA } })
    if (sres.ok) {
      const list = (await sres.json()) as LrclibRecord[]
      const dur = track.durationMs / 1000
      record =
        list.find((r) => (r.syncedLyrics || r.plainLyrics) && (!dur || Math.abs((r.duration ?? 0) - dur) <= 3)) ?? null
    }
  } else {
    throw new Error(`Lyrics service returned ${res.status}`)
  }
  if (!record) return null
  const text = record.syncedLyrics || record.plainLyrics || ''
  if (!text.trim()) return null
  return saveLyrics(trackId, text, 'lrclib')
}
