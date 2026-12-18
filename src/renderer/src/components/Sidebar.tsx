import { useMemo, useState, type ReactNode } from 'react'
import type { PlaylistFolder, PlaylistSummary } from '@shared/types'
import { player } from '../audio/player'
import { invoke } from '../lib/api'
import { selectActiveTracks, useLibrary } from '../state/library'
import { resolvePlaylistRows, usePlaylists } from '../state/playlists'
import { errorMessage, navigate, toast, useUi, type MenuItem, type Route } from '../state/ui'
import { t, locale } from '../i18n'
import { Icon, ResonaSymbol, type IconName } from './Icon'
import { confirmDialog, openDialog, promptDialog, showMenu, showMenuBelow } from './overlays'
import { addToPlaylist, isTrackDrag, readTrackDrag } from '../actions/tracks'
import { PlaylistDialog } from '../dialogs/PlaylistDialog'
import { SmartPlaylistDialog } from '../dialogs/SmartPlaylistDialog'
import { ACTIVE_STATUSES, useImportJobs } from '../state/imports'

const DND_PLAYLIST = 'application/x-resona-playlist'
const DND_FOLDER = 'application/x-resona-folder'

function Wordmark(): ReactNode {
  return (
    <svg className="wordmark" viewBox="0 0 122.5 19" height="13" aria-label="Resona" role="img">
      <path
        fill="currentColor"
        d="M0 18.5V9.5A9.5 9.5 0 0 1 9.5 0v3A6.5 6.5 0 0 0 3 9.5v9zM28.72 16.22A9.5 9.5 0 1 1 31.38 11H15.68A6.5 6.5 0 0 0 26.6 14.1zM15.68 8H28.32A6.5 6.5 0 0 0 15.68 8zM45.39 1.61A5.5 5.5 0 1 0 41.5 11H44.5A2.5 2.5 0 1 1 42.73 15.27L40.61 17.39A5.5 5.5 0 1 0 44.5 8H41.5A2.5 2.5 0 1 1 43.27 3.73zM64 0a9.5 9.5 0 1 1 0 19a9.5 9.5 0 1 1 0-19zm0 3a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13zM78.5 18.5V9.5a9.5 9.5 0 0 1 19 0v9h-3V9.5a6.5 6.5 0 0 0-13 0v9zM113 0a9.5 9.5 0 1 1 0 19a9.5 9.5 0 1 1 0-19zm0 3a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13zM119.5 0.5h3v18h-3z"
      />
    </svg>
  )
}

function isActive(route: Route, target: Route): boolean {
  if (route.view === target.view) {
    if (target.view === 'playlist' && route.view === 'playlist') return route.id === target.id
    return true
  }
  if (target.view === 'albums' && route.view === 'album') return true
  if (target.view === 'artists' && route.view === 'artist') return true
  if (target.view === 'genres' && route.view === 'genre') return true
  return false
}

function NavItem({ icon, label, target, count, badge }: { icon: IconName; label: string; target: Route; count?: number; badge?: ReactNode }): ReactNode {
  const route = useUi((s) => s.route)
  const active = isActive(route, target)
  return (
    <button type="button" className={`nav-item ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined} onClick={() => navigate(target)}>
      <Icon name={icon} size={16} />
      <span className="nav-label ellipsis">{label}</span>
      {badge}
      {count !== undefined && count > 0 && <span className="nav-count num">{count.toLocaleString(locale())}</span>}
    </button>
  )
}

/* ───────── playlist actions ───────── */

export async function playPlaylist(p: PlaylistSummary, shuffle = false): Promise<void> {
  const detail = p.kind === 'manual' ? await usePlaylists.getState().loadDetail(p.id) : undefined
  const rows = resolvePlaylistRows(p, detail ?? undefined, useLibrary.getState().byId)
  const ids = rows.map((r) => r.track.id)
  if (!ids.length) {
    toast(t('“{name}” is empty', { name: p.name }))
    return
  }
  const ctx = { type: 'playlist' as const, id: p.id, label: p.name }
  if (shuffle) await player.shufflePlay(ids, ctx, p.id)
  else await player.playTracks(ids, 0, ctx, p.id)
}

export async function renamePlaylist(p: PlaylistSummary): Promise<void> {
  const name = await promptDialog({ title: t('Rename playlist'), label: t('Name'), initial: p.name, confirmLabel: t('Rename') })
  if (name && name !== p.name) await invoke('playlists.update', p.id, { name })
}

export async function deletePlaylist(p: PlaylistSummary): Promise<void> {
  const ok = await confirmDialog({
    title: t('Delete “{name}”?', { name: p.name }),
    message: t('The playlist and its volume settings are removed. Tracks stay in your library.'),
    confirmLabel: t('Delete'),
    danger: true
  })
  if (!ok) return
  await invoke('playlists.delete', p.id)
  const route = useUi.getState().route
  if (route.view === 'playlist' && route.id === p.id) navigate({ view: 'songs' })
}

export async function exportPlaylist(p: PlaylistSummary, format: 'm3u8' | 'json'): Promise<void> {
  try {
    const detail = p.kind === 'manual' ? await usePlaylists.getState().loadDetail(p.id) : undefined
    const ids = resolvePlaylistRows(p, detail ?? undefined, useLibrary.getState().byId).map((r) => r.track.id)
    const file = await invoke('playlists.export', p.id, format, ids)
    if (file) toast(t('Exported to {file}', { file }), 'success', { label: t('Show'), run: () => void invoke('app.showItemInFolder', file) })
  } catch (err) {
    toast(errorMessage(err), 'error')
  }
}

export function playlistMenu(p: PlaylistSummary, folders: PlaylistFolder[]): MenuItem[] {
  return [
    { label: t('Play'), icon: 'play', onSelect: () => void playPlaylist(p) },
    { label: t('Shuffle'), icon: 'shuffle', onSelect: () => void playPlaylist(p, true) },
    { separator: true },
    { label: t('Rename…'), icon: 'edit', onSelect: () => void renamePlaylist(p) },
    { label: t('Edit details…'), icon: 'image', onSelect: () => openDialog((close) => <PlaylistDialog playlist={p} onClose={close} />) },
    ...(p.kind === 'smart'
      ? [{ label: t('Edit rules…'), icon: 'smart', onSelect: () => openDialog((close) => <SmartPlaylistDialog playlist={p} onClose={close} />) }]
      : []),
    { label: t('Duplicate'), icon: 'duplicate', onSelect: () => void invoke('playlists.duplicate', p.id) },
    {
      label: t('Move to folder'),
      icon: 'folder',
      submenu: [
        { label: t('No folder'), checked: p.folderId === null, onSelect: () => void invoke('playlists.update', p.id, { folderId: null }) },
        ...(folders.length ? [{ separator: true }] : []),
        ...folders.map((f) => ({ label: f.name, checked: p.folderId === f.id, onSelect: () => void invoke('playlists.update', p.id, { folderId: f.id }) }))
      ]
    },
    {
      label: t('Export'),
      icon: 'export',
      submenu: [
        { label: t('M3U8 playlist (other players)'), onSelect: () => void exportPlaylist(p, 'm3u8') },
        { label: t('Resona playlist (with volume settings)'), onSelect: () => void exportPlaylist(p, 'json') }
      ]
    },
    { label: t('Statistics'), icon: 'stats', onSelect: () => navigate({ view: 'stats' }) },
    { separator: true },
    { label: t('Delete playlist…'), icon: 'trash', danger: true, onSelect: () => void deletePlaylist(p) }
  ]
}

export async function createPlaylistFlow(folderId: number | null = null): Promise<void> {
  const name = await promptDialog({ title: t('New playlist'), label: t('Name'), initial: t('New playlist'), confirmLabel: t('Create') })
  if (!name) return
  try {
    const p = await invoke('playlists.create', { name, folderId })
    navigate({ view: 'playlist', id: p.id })
  } catch (err) {
    toast(errorMessage(err), 'error')
  }
}

export async function importPlaylistsFlow(): Promise<void> {
  try {
    const r = await invoke('playlists.import')
    if (!r.imported.length) return
    toast(
      t('Imported {n} playlist(s){missing}', {
        n: r.imported.length,
        missing: r.missing ? t(' — {m} tracks could not be found', { m: r.missing }) : ''
      }),
      r.missing ? 'info' : 'success'
    )
    navigate({ view: 'playlist', id: r.imported[0].id })
  } catch (err) {
    toast(errorMessage(err), 'error')
  }
}

function newMenu(): MenuItem[] {
  return [
    { label: t('New playlist…'), icon: 'playlist', onSelect: () => void createPlaylistFlow() },
    { label: t('New smart playlist…'), icon: 'smart', onSelect: () => openDialog((close) => <SmartPlaylistDialog playlist={null} onClose={close} />) },
    {
      label: t('New folder…'),
      icon: 'folder-plus',
      onSelect: async () => {
        const name = await promptDialog({ title: t('New folder'), label: t('Name'), initial: t('New folder'), confirmLabel: t('Create') })
        if (name) await invoke('playlists.createFolder', name)
      }
    },
    { separator: true },
    { label: t('Import playlist file…'), icon: 'import', onSelect: () => void importPlaylistsFlow() }
  ]
}

/* ───────── playlist tree ───────── */

function PlaylistItem({
  p,
  folders,
  onReorderDrop,
  depth
}: {
  p: PlaylistSummary
  folders: PlaylistFolder[]
  onReorderDrop: (draggedId: number, targetId: number, after: boolean) => void
  depth: number
}): ReactNode {
  const route = useUi((s) => s.route)
  const active = route.view === 'playlist' && route.id === p.id
  const [over, setOver] = useState<'add' | 'before' | 'after' | null>(null)
  return (
    <button
      type="button"
      className={`nav-item pl-item ${active ? 'active' : ''} ${over === 'add' ? 'drop-add' : ''} ${over === 'before' ? 'drop-before' : ''} ${over === 'after' ? 'drop-after' : ''}`}
      style={{ paddingLeft: 10 + depth * 14 }}
      data-playlist-drop={p.kind === 'manual' ? p.id : undefined}
      draggable
      onClick={() => navigate({ view: 'playlist', id: p.id })}
      onDoubleClick={() => void playPlaylist(p)}
      onContextMenu={(e) => showMenu(e, playlistMenu(p, folders))}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData(DND_PLAYLIST, String(p.id))
      }}
      onDragOver={(e) => {
        if (isTrackDrag(e)) {
          if (p.kind !== 'manual') return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          setOver('add')
        } else if (e.dataTransfer.types.includes(DND_PLAYLIST)) {
          e.preventDefault()
          const r = e.currentTarget.getBoundingClientRect()
          setOver(e.clientY - r.top < r.height / 2 ? 'before' : 'after')
        }
      }}
      onDragLeave={() => setOver(null)}
      onDrop={(e) => {
        const mode = over
        setOver(null)
        const tracks = readTrackDrag(e)
        if (tracks) {
          e.preventDefault()
          if (p.kind === 'manual') void addToPlaylist(p.id, tracks.trackIds)
          return
        }
        const raw = e.dataTransfer.getData(DND_PLAYLIST)
        if (raw) {
          e.preventDefault()
          const id = Number(raw)
          if (id !== p.id) onReorderDrop(id, p.id, mode === 'after')
        }
      }}
      title={p.description || p.name}
    >
      <Icon name={p.kind === 'smart' ? 'smart' : 'playlist'} size={15} />
      <span className="nav-label ellipsis">{p.name}</span>
    </button>
  )
}

function PlaylistTree(): ReactNode {
  const snapshot = usePlaylists((s) => s.snapshot)
  const [rootOver, setRootOver] = useState(false)
  const folders = useMemo(() => [...snapshot.folders].sort((a, b) => a.position - b.position), [snapshot.folders])
  const grouped = useMemo(() => {
    const m = new Map<number | null, PlaylistSummary[]>()
    for (const p of [...snapshot.playlists].sort((a, b) => a.position - b.position)) {
      const k = p.folderId
      const list = m.get(k) ?? []
      list.push(p)
      m.set(k, list)
    }
    return m
  }, [snapshot.playlists])

  const layoutWith = (draggedId: number, targetFolder: number | null, beforeId: number | null) => {
    const order: { id: number; folderId: number | null }[] = []
    const groups: (number | null)[] = [...folders.map((f) => f.id), null]
    for (const g of groups) {
      const list = (grouped.get(g) ?? []).filter((p) => p.id !== draggedId)
      if (g === targetFolder) {
        const at = beforeId === null ? list.length : Math.max(0, list.findIndex((p) => p.id === beforeId))
        list.splice(at, 0, { id: draggedId } as PlaylistSummary)
      }
      for (const p of list) order.push({ id: p.id, folderId: g })
    }
    void invoke('playlists.reorder', order)
  }

  const onReorderDrop = (draggedId: number, targetId: number, after: boolean) => {
    const target = snapshot.playlists.find((p) => p.id === targetId)
    if (!target) return
    const list = (grouped.get(target.folderId) ?? []).filter((p) => p.id !== draggedId)
    const idx = list.findIndex((p) => p.id === targetId)
    const beforeId = after ? (list[idx + 1]?.id ?? null) : targetId
    layoutWith(draggedId, target.folderId, beforeId)
  }

  const folderMenu = (f: PlaylistFolder): MenuItem[] => [
    { label: t('New playlist here…'), icon: 'plus', onSelect: () => void createPlaylistFlow(f.id) },
    {
      label: t('Rename…'),
      icon: 'edit',
      onSelect: async () => {
        const name = await promptDialog({ title: t('Rename folder'), label: t('Name'), initial: f.name, confirmLabel: t('Rename') })
        if (name) await invoke('playlists.renameFolder', f.id, name)
      }
    },
    { separator: true },
    {
      label: t('Delete folder…'),
      icon: 'trash',
      danger: true,
      onSelect: async () => {
        const ok = await confirmDialog({
          title: t('Delete folder “{name}”?', { name: f.name }),
          message: t('Its playlists are kept and moved out of the folder.'),
          confirmLabel: t('Delete folder'),
          danger: true
        })
        if (ok) await invoke('playlists.deleteFolder', f.id)
      }
    }
  ]

  return (
    <div
      className={`pl-tree ${rootOver ? 'drop-root' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(DND_PLAYLIST) && e.target === e.currentTarget) {
          e.preventDefault()
          setRootOver(true)
        }
      }}
      onDragLeave={() => setRootOver(false)}
      onDrop={(e) => {
        setRootOver(false)
        const raw = e.dataTransfer.getData(DND_PLAYLIST)
        if (raw && e.target === e.currentTarget) {
          e.preventDefault()
          layoutWith(Number(raw), null, null)
        }
      }}
    >
      {folders.map((f) => (
        <div key={f.id} className="pl-folder">
          <button
            type="button"
            className="nav-item pl-folder-head"
            draggable
            onClick={() => void invoke('playlists.setFolderCollapsed', f.id, !f.collapsed)}
            onContextMenu={(e) => showMenu(e, folderMenu(f))}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData(DND_FOLDER, String(f.id))
            }}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes(DND_PLAYLIST) || e.dataTransfer.types.includes(DND_FOLDER)) {
                e.preventDefault()
                e.currentTarget.classList.add('drop-add')
              }
            }}
            onDragLeave={(e) => e.currentTarget.classList.remove('drop-add')}
            onDrop={(e) => {
              e.currentTarget.classList.remove('drop-add')
              const pl = e.dataTransfer.getData(DND_PLAYLIST)
              const fo = e.dataTransfer.getData(DND_FOLDER)
              if (pl) {
                e.preventDefault()
                layoutWith(Number(pl), f.id, null)
              } else if (fo && Number(fo) !== f.id) {
                e.preventDefault()
                const ids = folders.map((x) => x.id).filter((id) => id !== Number(fo))
                ids.splice(ids.indexOf(f.id), 0, Number(fo))
                void invoke('playlists.reorderFolders', ids)
              }
            }}
          >
            <Icon name={f.collapsed ? 'chevron-right' : 'chevron-down'} size={12} />
            <span className="nav-label ellipsis">{f.name}</span>
            <span className="nav-count num">{grouped.get(f.id)?.length ?? 0}</span>
          </button>
          {!f.collapsed &&
            (grouped.get(f.id) ?? []).map((p) => <PlaylistItem key={p.id} p={p} folders={folders} onReorderDrop={onReorderDrop} depth={1} />)}
        </div>
      ))}
      {(grouped.get(null) ?? []).map((p) => (
        <PlaylistItem key={p.id} p={p} folders={folders} onReorderDrop={onReorderDrop} depth={0} />
      ))}
      {!snapshot.playlists.length && (
        <button type="button" className="nav-item faint" onClick={() => void createPlaylistFlow()}>
          <Icon name="plus" size={15} />
          <span className="nav-label">{t('Create a playlist')}</span>
        </button>
      )}
    </div>
  )
}

function LibraryStatus(): ReactNode {
  const scan = useLibrary((s) => s.scan)
  const analysis = useLibrary((s) => s.analysis)
  if (scan?.active) {
    const pct = scan.total ? Math.round((scan.done / scan.total) * 100) : 0
    return (
      <div className="lib-status" title={scan.current ?? undefined}>
        <span className="spinner" />
        <span className="ellipsis">
          {scan.phase === 'discovering' ? t('Looking for music…') : t('Scanning library {p}%', { p: pct })}
        </span>
      </div>
    )
  }
  if (analysis?.active && analysis.pending > 0) {
    return (
      <button type="button" className="lib-status" onClick={() => navigate({ view: 'settings', section: 'audio' })} title={t('Measuring loudness (EBU R128) for normalization')}>
        <Icon name="loudness" size={14} />
        <span className="ellipsis">{t('Analyzing loudness · {n} left', { n: analysis.pending.toLocaleString(locale()) })}</span>
      </button>
    )
  }
  return null
}

export function Sidebar(): ReactNode {
  const active = useLibrary(selectActiveTracks)
  const counts = useMemo(() => ({ songs: active.length, favorites: active.filter((x) => x.favorite).length }), [active])
  const jobs = useImportJobs((s) => s.jobs)
  const activeJobs = jobs.filter((j) => ACTIVE_STATUSES.has(j.status)).length

  return (
    <aside className="sidebar" aria-label={t('Navigation')}>
      <div className="brand drag-region">
        <span className="brand-symbol">
          <ResonaSymbol size={20} />
        </span>
        <Wordmark />
      </div>
      <nav className="sidebar-scroll">
        <div className="nav-section">
          <NavItem icon="songs" label={t('Songs')} target={{ view: 'songs' }} count={counts.songs} />
          <NavItem icon="album" label={t('Albums')} target={{ view: 'albums' }} />
          <NavItem icon="artist" label={t('Artists')} target={{ view: 'artists' }} />
          <NavItem icon="genre" label={t('Genres')} target={{ view: 'genres' }} />
          <NavItem icon="inbox" label={t('Recently added')} target={{ view: 'recent' }} />
          <NavItem icon="heart" label={t('Favorites')} target={{ view: 'favorites' }} count={counts.favorites} />
          <NavItem icon="history" label={t('History')} target={{ view: 'history' }} />
        </div>
        <div className="nav-section">
          <div className="nav-heading">
            <span>{t('Playlists')}</span>
            <button type="button" className="icon-btn sm" aria-label={t('New…')} data-tip={t('New…')} onClick={(e) => showMenuBelow(e.currentTarget, newMenu())}>
              <Icon name="plus" size={14} />
            </button>
          </div>
          <PlaylistTree />
        </div>
      </nav>
      <div className="sidebar-foot">
        <LibraryStatus />
        <NavItem
          icon="import"
          label={t('Import')}
          target={{ view: 'import' }}
          badge={activeJobs > 0 ? <span className="badge accent num">{activeJobs}</span> : undefined}
        />
        <NavItem icon="stats" label={t('Statistics')} target={{ view: 'stats' }} />
        <NavItem icon="settings" label={t('Settings')} target={{ view: 'settings' }} />
      </div>
    </aside>
  )
}
