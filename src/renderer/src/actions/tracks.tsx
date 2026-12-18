/** Track context menu and the actions behind it. Shared by every list in the app. */
import type { PlayContext, PlaylistSummary, Track } from '@shared/types'
import { player } from '../audio/player'
import { invoke } from '../lib/api'
import { albumKeyOf, artistKeyOf, getTrack } from '../state/library'
import { usePlaylists } from '../state/playlists'
import { errorMessage, navigate, toast, useUi, type MenuItem } from '../state/ui'
import { t } from '../i18n'
import { confirmDialog, openDialog, promptDialog } from '../components/overlays'
import { MetadataDialog } from '../dialogs/MetadataDialog'
import { VolumeDialog } from '../dialogs/VolumeDialog'
import { LyricsDialog } from '../dialogs/LyricsDialog'

export async function addToPlaylist(playlistId: number, trackIds: number[]): Promise<void> {
  try {
    const added = await invoke('playlists.addTracks', playlistId, trackIds)
    const p = usePlaylists.getState().snapshot.playlists.find((x) => x.id === playlistId)
    toast(
      added === trackIds.length
        ? t('Added {n} to “{name}”', { n: trackIds.length === 1 ? t('1 track') : t('{n} tracks', { n: trackIds.length }), name: p?.name ?? '' })
        : added === 0
          ? t('Already in “{name}”', { name: p?.name ?? '' })
          : t('Added {added} of {n} tracks to “{name}” (the rest were already there)', { added, n: trackIds.length, name: p?.name ?? '' }),
      added > 0 ? 'success' : 'info'
    )
  } catch (err) {
    toast(errorMessage(err), 'error')
  }
}

export async function newPlaylistWith(trackIds: number[]): Promise<void> {
  const name = await promptDialog({ title: t('New playlist'), label: t('Name'), initial: t('New playlist'), confirmLabel: t('Create') })
  if (!name) return
  try {
    const p = await invoke('playlists.create', { name, trackIds })
    toast(t('Created “{name}”', { name: p.name }), 'success', { label: t('Open'), run: () => navigate({ view: 'playlist', id: p.id }) })
  } catch (err) {
    toast(errorMessage(err), 'error')
  }
}

export function playlistSubmenu(trackIds: number[], excludeId?: number | null): MenuItem[] {
  const { playlists, folders } = usePlaylists.getState().snapshot
  const manual = playlists.filter((p) => p.kind === 'manual' && p.id !== excludeId)
  const byFolder = new Map<number | null, PlaylistSummary[]>()
  for (const p of manual) {
    const list = byFolder.get(p.folderId) ?? []
    list.push(p)
    byFolder.set(p.folderId, list)
  }
  const item = (p: PlaylistSummary): MenuItem => ({ label: p.name, icon: 'playlist', onSelect: () => void addToPlaylist(p.id, trackIds) })
  const items: MenuItem[] = [{ label: t('New playlist…'), icon: 'plus', onSelect: () => void newPlaylistWith(trackIds) }]
  if (manual.length) items.push({ separator: true })
  for (const f of folders) {
    const list = byFolder.get(f.id)
    if (list?.length) items.push({ label: f.name, icon: 'folder', submenu: list.map(item) })
  }
  for (const p of byFolder.get(null) ?? []) items.push(item(p))
  return items
}

export async function deleteFromLibrary(tracks: Track[]): Promise<void> {
  const ok = await confirmDialog({
    title: tracks.length === 1 ? t('Remove “{title}” from the library?', { title: tracks[0].title }) : t('Remove {n} tracks from the library?', { n: tracks.length }),
    message: t('They move to Recently deleted, where you can restore them. Files on disk are not touched.'),
    confirmLabel: t('Remove'),
    danger: true
  })
  if (!ok) return
  await invoke('library.deleteTracks', tracks.map((x) => x.id))
  const ids = tracks.map((x) => x.id)
  toast(tracks.length === 1 ? t('Moved to Recently deleted') : t('{n} tracks moved to Recently deleted', { n: tracks.length }), 'info', {
    label: t('Undo'),
    run: () => void invoke('library.restoreTracks', ids)
  })
}

export async function chooseArtwork(trackIds: number[]): Promise<void> {
  const [file] = await invoke('app.openDialog', { kind: 'image' })
  if (!file) return
  try {
    await invoke('library.setArtwork', trackIds, file)
    toast(t('Artwork updated'), 'success')
  } catch (err) {
    toast(errorMessage(err), 'error')
  }
}

export async function fetchArtwork(trackIds: number[]): Promise<void> {
  toast(t('Looking up artwork on MusicBrainz…'))
  try {
    const r = await invoke('library.fetchArtworkOnline', trackIds)
    toast(
      r.found ? t('Found artwork for {n} of {m} albums', { n: r.found, m: r.searched }) : t('No artwork found online'),
      r.found ? 'success' : 'info'
    )
  } catch (err) {
    toast(errorMessage(err), 'error')
  }
}

export async function relocate(track: Track): Promise<void> {
  const [file] = await invoke('app.openDialog', { kind: 'media' })
  if (!file) return
  try {
    const updated = await invoke('library.relocateTrack', track.id, file)
    if (updated) toast(t('File located'), 'success')
  } catch (err) {
    toast(errorMessage(err), 'error')
  }
}

export interface TrackMenuOptions {
  tracks: Track[]
  context: PlayContext
  playlistId?: number | null
  /** Play these tracks (the list decides the order and starting point). */
  onPlay?: () => void
  /** Remove from the current playlist (manual playlists). */
  onRemove?: () => void
  /** Extra items appended before the destructive section. */
  extra?: MenuItem[]
}

export function trackMenu(opts: TrackMenuOptions): MenuItem[] {
  const { tracks, playlistId = null } = opts
  const ids = tracks.map((x) => x.id)
  const single = tracks.length === 1 ? tracks[0] : null
  const allFav = tracks.every((x) => x.favorite)
  const missing = single?.missing
  const items: MenuItem[] = []
  if (opts.onPlay) items.push({ label: t('Play'), icon: 'play', onSelect: opts.onPlay })
  items.push(
    { label: t('Play next'), icon: 'play-next', onSelect: () => player.playNext(ids, playlistId) },
    { label: t('Add to queue'), icon: 'add-queue', onSelect: () => player.addToQueue(ids, playlistId) },
    { separator: true },
    { label: t('Add to playlist'), icon: 'list-add', submenu: playlistSubmenu(ids, playlistId) },
    {
      label: allFav ? t('Remove from favorites') : t('Add to favorites'),
      icon: allFav ? 'heart-filled' : 'heart',
      onSelect: () => void invoke('library.setFavorite', ids, !allFav)
    },
    {
      label: playlistId != null ? t('Volume in this playlist…') : t('Track volume…'),
      icon: 'volume-2',
      onSelect: () => openDialog((close) => <VolumeDialog trackIds={ids} playlistId={playlistId} onClose={close} />)
    },
    { separator: true }
  )
  if (single) {
    items.push(
      { label: t('Go to album'), icon: 'album', disabled: !single.album, onSelect: () => navigate({ view: 'album', key: albumKeyOf(single) }) },
      {
        label: t('Go to artist'),
        icon: 'artist',
        onSelect: () => navigate({ view: 'artist', key: artistKeyOf(single.artist) })
      },
      { separator: true }
    )
  }
  items.push({
    label: single ? t('Edit info…') : t('Edit info for {n} tracks…', { n: tracks.length }),
    icon: 'edit',
    onSelect: () => openDialog((close) => <MetadataDialog trackIds={ids} onClose={close} />)
  })
  if (single) {
    items.push({ label: t('Lyrics…'), icon: 'lyrics', onSelect: () => openDialog((close) => <LyricsDialog trackId={single.id} onClose={close} />) })
  }
  items.push({
    label: t('Artwork'),
    icon: 'image',
    submenu: [
      { label: t('Choose image…'), icon: 'image', onSelect: () => void chooseArtwork(ids) },
      { label: t('Find artwork online'), icon: 'globe', onSelect: () => void fetchArtwork(ids) },
      { label: t('Use the file’s own artwork'), icon: 'undo', onSelect: () => void invoke('library.setArtwork', ids, null) }
    ]
  })
  items.push({
    label: t('Analyze loudness again'),
    icon: 'loudness',
    onSelect: () => {
      void invoke('library.analyze', ids, false)
      toast(t('Loudness analysis queued'))
    }
  })
  if (single) {
    if (missing) items.push({ label: t('Locate file…'), icon: 'search', onSelect: () => void relocate(single) })
    else items.push({ label: t('Show in folder'), icon: 'folder', onSelect: () => void invoke('library.revealInFolder', single.id) })
  }
  if (opts.extra?.length) items.push({ separator: true }, ...opts.extra)
  items.push({ separator: true })
  if (opts.onRemove) items.push({ label: t('Remove from playlist'), icon: 'minus', onSelect: opts.onRemove })
  items.push({ label: t('Remove from library…'), icon: 'trash', danger: true, onSelect: () => void deleteFromLibrary(tracks) })
  return items
}

export function openTrackMenu(e: React.MouseEvent | MouseEvent, opts: TrackMenuOptions): void {
  e.preventDefault()
  e.stopPropagation()
  useUi.getState().openMenu(e.clientX, e.clientY, trackMenu(opts))
}

/** Tracks by id, skipping any that left the library. */
export function tracksFor(ids: number[]): Track[] {
  return ids.map((id) => getTrack(id)).filter((x): x is Track => Boolean(x))
}

/* ───────── drag and drop payload ───────── */

export const DND_TRACKS = 'application/x-resona-tracks'

export interface TrackDragPayload {
  trackIds: number[]
  /** Entry ids when dragged from a manual playlist (for reordering). */
  entryIds?: number[]
  sourcePlaylistId?: number | null
}

export function setTrackDrag(e: React.DragEvent, payload: TrackDragPayload, label: string): void {
  e.dataTransfer.effectAllowed = 'copyMove'
  e.dataTransfer.setData(DND_TRACKS, JSON.stringify(payload))
  e.dataTransfer.setData('text/plain', label)
  const ghost = document.createElement('div')
  ghost.className = 'drag-ghost'
  ghost.textContent = label
  document.body.appendChild(ghost)
  e.dataTransfer.setDragImage(ghost, -12, -8)
  window.setTimeout(() => ghost.remove(), 0)
}

export function readTrackDrag(e: React.DragEvent): TrackDragPayload | null {
  const raw = e.dataTransfer.getData(DND_TRACKS)
  if (!raw) return null
  try {
    return JSON.parse(raw) as TrackDragPayload
  } catch {
    return null
  }
}

export function isTrackDrag(e: React.DragEvent): boolean {
  return e.dataTransfer.types.includes(DND_TRACKS)
}
