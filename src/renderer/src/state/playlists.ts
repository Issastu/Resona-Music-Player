import { useMemo } from 'react'
import { create } from 'zustand'
import { evaluateSmart, sortTracks } from '@shared/smart'
import type { PlaylistDetail, PlaylistSummary, PlaylistsSnapshot, Track } from '@shared/types'
import { invoke, on } from '../lib/api'
import { useLibrary } from './library'

interface PlaylistsState {
  loaded: boolean
  snapshot: PlaylistsSnapshot
  /** Manual playlist entries, by playlist id. */
  details: Map<number, PlaylistDetail>
  /** Playlist-specific volume profiles, by playlist id → (track id → volume). */
  profiles: Map<number, Record<number, number>>
  load: () => Promise<void>
  loadDetail: (id: number) => Promise<PlaylistDetail | null>
  loadProfile: (id: number) => Promise<Record<number, number>>
}

export const usePlaylists = create<PlaylistsState>((set, get) => ({
  loaded: false,
  snapshot: { playlists: [], folders: [] },
  details: new Map(),
  profiles: new Map(),
  load: async () => {
    const snapshot = await invoke('playlists.list')
    set({ snapshot, loaded: true })
  },
  loadDetail: async (id) => {
    const d = await invoke('playlists.get', id)
    set((s) => {
      const details = new Map(s.details)
      if (d) details.set(id, d)
      else details.delete(id)
      return { details }
    })
    return d
  },
  loadProfile: async (id) => {
    const cached = get().profiles.get(id)
    if (cached) return cached
    const p = await invoke('volumes.getPlaylistProfile', id)
    set((s) => {
      const profiles = new Map(s.profiles)
      profiles.set(id, p)
      return { profiles }
    })
    return p
  }
}))

on('playlists.changed', (snapshot) => {
  usePlaylists.setState((s) => {
    const ids = new Set(snapshot.playlists.map((p) => p.id))
    const details = new Map([...s.details].filter(([id]) => ids.has(id)))
    const profiles = new Map([...s.profiles].filter(([id]) => ids.has(id)))
    return { snapshot, details, profiles }
  })
})

on('playlists.contentChanged', ({ playlistId }) => {
  if (usePlaylists.getState().details.has(playlistId)) void usePlaylists.getState().loadDetail(playlistId)
})

on('volumes.changed', async ({ playlistId }) => {
  if (playlistId === null) return
  const p = await invoke('volumes.getPlaylistProfile', playlistId)
  usePlaylists.setState((s) => {
    const profiles = new Map(s.profiles)
    profiles.set(playlistId, p)
    return { profiles }
  })
})

export function playlistById(id: number): PlaylistSummary | undefined {
  return usePlaylists.getState().snapshot.playlists.find((p) => p.id === id)
}

export interface PlaylistRow {
  entryId: number
  track: Track
}

/** The tracks of a playlist in display order (smart rules or manual order + the playlist's sort). */
export function resolvePlaylistRows(p: PlaylistSummary, detail: PlaylistDetail | undefined, byId: Map<number, Track>): PlaylistRow[] {
  if (p.kind === 'smart') {
    const tracks = p.rules ? evaluateSmart([...byId.values()], p.rules) : []
    const sorted = p.sort.field === 'manual' ? tracks : sortTracks(tracks, p.sort)
    return sorted.map((t) => ({ entryId: -t.id, track: t }))
  }
  if (!detail) return []
  const rows: PlaylistRow[] = []
  for (const e of detail.entries) {
    const t = byId.get(e.trackId)
    if (t && t.deletedAt === null) rows.push({ entryId: e.entryId, track: t })
  }
  if (p.sort.field === 'manual') return rows
  const order = new Map(sortTracks(rows.map((r) => r.track), p.sort).map((t, i) => [t.id, i]))
  return [...rows].sort((a, b) => (order.get(a.track.id) ?? 0) - (order.get(b.track.id) ?? 0))
}

export function usePlaylistRows(id: number): { playlist: PlaylistSummary | undefined; rows: PlaylistRow[]; loading: boolean } {
  const playlist = usePlaylists((s) => s.snapshot.playlists.find((p) => p.id === id))
  const detail = usePlaylists((s) => s.details.get(id))
  const byId = useLibrary((s) => s.byId)
  const rows = useMemo(() => (playlist ? resolvePlaylistRows(playlist, detail, byId) : []), [playlist, detail, byId])
  return { playlist, rows, loading: Boolean(playlist && playlist.kind === 'manual' && !detail) }
}
