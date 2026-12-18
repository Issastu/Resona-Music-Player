import { create } from 'zustand'
import type { AnalysisProgress, LibraryChange, LibraryFolder, ScanProgress, Track } from '@shared/types'
import { invoke, on } from '../lib/api'
import { collator, fold } from '../lib/text'
import { t as translate } from '../i18n'

export interface Album {
  key: string
  title: string
  artist: string
  year: number | null
  artworkId: string | null
  trackIds: number[]
  durationMs: number
  addedAt: number
  genre: string
}

export interface Artist {
  key: string
  name: string
  trackIds: number[]
  albumKeys: Set<string>
  artworkId: string | null
  durationMs: number
  listenedMs: number
}

export interface Genre {
  key: string
  name: string
  trackIds: number[]
  artworkId: string | null
  durationMs: number
}

interface LibraryState {
  loaded: boolean
  byId: Map<number, Track>
  /** Bumped on every change; use as a memo dependency. */
  version: number
  folders: LibraryFolder[]
  scan: ScanProgress | null
  analysis: AnalysisProgress | null
  load: () => Promise<void>
  refreshFolders: () => Promise<void>
}

export const useLibrary = create<LibraryState>((set) => ({
  loaded: false,
  byId: new Map(),
  version: 0,
  folders: [],
  scan: null,
  analysis: null,
  load: async () => {
    const [tracks, folders, scan, analysis] = await Promise.all([
      invoke('library.getTracks'),
      invoke('library.getFolders'),
      invoke('library.scanStatus'),
      invoke('library.analysisStatus')
    ])
    const byId = new Map(tracks.map((t) => [t.id, t]))
    searchCache.clear()
    set((s) => ({ loaded: true, byId, folders, scan, analysis, version: s.version + 1 }))
  },
  refreshFolders: async () => {
    set({ folders: await invoke('library.getFolders') })
  }
}))

let foldersTimer: number | null = null

function applyChange(change: LibraryChange): void {
  if (change.reset) {
    void useLibrary.getState().load()
    return
  }
  useLibrary.setState((s) => {
    const byId = new Map(s.byId)
    for (const t of change.upserted) {
      byId.set(t.id, t)
      searchCache.delete(t.id)
    }
    for (const id of change.removed) {
      byId.delete(id)
      searchCache.delete(id)
    }
    return { byId, version: s.version + 1 }
  })
  if (foldersTimer === null) {
    foldersTimer = window.setTimeout(() => {
      foldersTimer = null
      void useLibrary.getState().refreshFolders()
    }, 1500)
  }
}

on('library.changed', applyChange)
on('library.scanProgress', (scan) => useLibrary.setState({ scan }))
on('library.analysisProgress', (analysis) => useLibrary.setState({ analysis }))

/* ───────────────────────────── derived data (memoised per version) ───────────────────────────── */

const searchCache = new Map<number, string>()

export function searchText(t: Track): string {
  let s = searchCache.get(t.id)
  if (s === undefined) {
    s = fold(`${t.title} ${t.artist} ${t.album} ${t.albumArtist} ${t.genre} ${t.year ?? ''}`)
    searchCache.set(t.id, s)
  }
  return s
}

function memo<T>(fn: (tracks: Track[]) => T): (state: { version: number; byId: Map<number, Track> }) => T {
  let lastVersion = -1
  let lastValue: T
  return (state) => {
    if (state.version !== lastVersion) {
      lastVersion = state.version
      lastValue = fn(activeTracks(state.byId))
    }
    return lastValue
  }
}

function activeTracks(byId: Map<number, Track>): Track[] {
  const out: Track[] = []
  for (const t of byId.values()) if (t.deletedAt === null) out.push(t)
  return out
}

export const selectActiveTracks = memo((tracks) => tracks)

export function albumKeyOf(t: Track): string {
  return `${fold(t.albumArtist || t.artist)}\u0000${fold(t.album)}`
}

export function artistKeyOf(name: string): string {
  return fold(name)
}

export const selectAlbums = memo((tracks): Album[] => {
  const map = new Map<string, Album>()
  for (const t of tracks) {
    if (!t.album) continue
    const key = albumKeyOf(t)
    let a = map.get(key)
    if (!a) {
      a = { key, title: t.album, artist: t.albumArtist || t.artist, year: t.year, artworkId: t.artworkId, trackIds: [], durationMs: 0, addedAt: t.addedAt, genre: t.genre }
      map.set(key, a)
    }
    a.trackIds.push(t.id)
    a.durationMs += t.durationMs
    a.addedAt = Math.max(a.addedAt, t.addedAt)
    if (!a.artworkId && t.artworkId) a.artworkId = t.artworkId
    if (!a.year && t.year) a.year = t.year
    if (!a.genre && t.genre) a.genre = t.genre
  }
  const byId = useLibrary.getState().byId
  for (const a of map.values()) {
    a.trackIds.sort((x, y) => {
      const p = byId.get(x)!
      const q = byId.get(y)!
      return (p.discNo ?? 1) - (q.discNo ?? 1) || (p.trackNo ?? 9999) - (q.trackNo ?? 9999) || collator.compare(p.title, q.title)
    })
  }
  return [...map.values()].sort((a, b) => collator.compare(a.title, b.title))
})

export const selectArtists = memo((tracks): Artist[] => {
  const map = new Map<string, Artist>()
  for (const t of tracks) {
    const name = t.artist || translate('Unknown artist')
    const key = t.artist ? artistKeyOf(t.artist) : ''
    let a = map.get(key)
    if (!a) {
      a = { key, name, trackIds: [], albumKeys: new Set(), artworkId: null, durationMs: 0, listenedMs: 0 }
      map.set(key, a)
    }
    a.trackIds.push(t.id)
    if (t.album) a.albumKeys.add(albumKeyOf(t))
    a.durationMs += t.durationMs
    a.listenedMs += t.listenedMs
    if (!a.artworkId && t.artworkId) a.artworkId = t.artworkId
  }
  return [...map.values()].sort((a, b) => (a.key === '' ? 1 : b.key === '' ? -1 : collator.compare(a.name, b.name)))
})

export const selectGenres = memo((tracks): Genre[] => {
  const map = new Map<string, Genre>()
  for (const t of tracks) {
    const key = fold(t.genre)
    let g = map.get(key)
    if (!g) {
      g = { key, name: t.genre || translate('No genre'), trackIds: [], artworkId: null, durationMs: 0 }
      map.set(key, g)
    }
    g.trackIds.push(t.id)
    g.durationMs += t.durationMs
    if (!g.artworkId && t.artworkId) g.artworkId = t.artworkId
  }
  return [...map.values()].sort((a, b) => (a.key === '' ? 1 : b.key === '' ? -1 : collator.compare(a.name, b.name)))
})

export function getTrack(id: number): Track | undefined {
  return useLibrary.getState().byId.get(id)
}

export function findTrackByPath(path: string): Track | undefined {
  const p = path.toLowerCase().replace(/\//g, '\\')
  for (const t of useLibrary.getState().byId.values()) if (t.path.toLowerCase() === p) return t
  return undefined
}
