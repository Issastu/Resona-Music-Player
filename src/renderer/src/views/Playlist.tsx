import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { PlaylistStats, SortSpec } from '@shared/types'
import { player } from '../audio/player'
import { invoke, on } from '../lib/api'
import { playlistArtUrl } from '../lib/art'
import { formatDuration, formatHours } from '../lib/format'
import { usePlaylistRows, usePlaylists } from '../state/playlists'
import { errorMessage, toast } from '../state/ui'
import { t, locale } from '../i18n'
import { Icon } from '../components/Icon'
import { Artwork, Empty } from '../components/ui'
import { confirmDialog, openDialog, showMenu } from '../components/overlays'
import { TrackTable } from '../components/TrackTable'
import { playlistMenu } from '../components/Sidebar'
import { PlaylistDialog } from '../dialogs/PlaylistDialog'
import { SmartPlaylistDialog } from '../dialogs/SmartPlaylistDialog'
import { FilterInput, PlayButtons, View, ViewHeader, filterTracks, summary, useViewScroll } from './common'

function Mosaic({ artworkIds, size }: { artworkIds: (string | null)[]; size: number }): ReactNode {
  const ids = [...new Set(artworkIds.filter(Boolean))].slice(0, 4) as string[]
  if (ids.length < 4) return <Artwork id={ids[0] ?? null} size={size} icon="playlist" large />
  return (
    <div className="mosaic" style={{ width: size, height: size }}>
      {ids.map((id) => (
        <Artwork key={id} id={id} size={size / 2} />
      ))}
    </div>
  )
}

function PlaylistStatsStrip({ id }: { id: number }): ReactNode {
  const [stats, setStats] = useState<PlaylistStats | null>(null)
  useEffect(() => {
    let alive = true
    const load = () => void invoke('stats.playlist', id).then((s) => alive && setStats(s)).catch(() => undefined)
    load()
    const off = on('stats.changed', load)
    return () => {
      alive = false
      off()
    }
  }, [id])
  if (!stats || stats.plays === 0) return null
  return (
    <div className="pl-stats">
      <div>
        <span className="pl-stat-v num">{formatHours(stats.listenedMs)}</span>
        <span className="pl-stat-l">{t('listened')}</span>
      </div>
      <div>
        <span className="pl-stat-v num">{stats.plays.toLocaleString(locale())}</span>
        <span className="pl-stat-l">{t('plays')}</span>
      </div>
      <div>
        <span className="pl-stat-v num">{stats.sessions.toLocaleString(locale())}</span>
        <span className="pl-stat-l">{t('sessions')}</span>
      </div>
      <div>
        <span className="pl-stat-v num">{formatDuration(stats.avgSessionMs)}</span>
        <span className="pl-stat-l">{t('avg. session')}</span>
      </div>
      {stats.mostPlayed && (
        <div className="pl-stat-wide">
          <span className="pl-stat-v ellipsis">{stats.mostPlayed.label}</span>
          <span className="pl-stat-l">{t('most played · {n} plays', { n: stats.mostPlayed.plays })}</span>
        </div>
      )}
    </div>
  )
}

function PlaylistBody({ id }: { id: number }): ReactNode {
  const scrollRef = useViewScroll()
  const { playlist, rows, loading } = usePlaylistRows(id)
  const detail = usePlaylists((s) => s.details.get(id))
  const folders = usePlaylists((s) => s.snapshot.folders)
  const profile = usePlaylists((s) => s.profiles.get(id))
  const [filter, setFilter] = useState('')

  useEffect(() => {
    void usePlaylists.getState().loadDetail(id)
    void usePlaylists.getState().loadProfile(id)
  }, [id])

  const tableRows = useMemo(() => {
    if (!filter.trim()) return rows.map((r) => ({ key: r.entryId, track: r.track }))
    const keep = new Set(filterTracks(rows.map((r) => r.track), filter).map((x) => x.id))
    return rows.filter((r) => keep.has(r.track.id)).map((r) => ({ key: r.entryId, track: r.track }))
  }, [rows, filter])

  if (!playlist) return <Empty icon="playlist" title={t('Playlist not found')} />
  const manual = playlist.kind === 'manual'
  const ids = rows.map((r) => r.track.id)
  const ctx = { type: 'playlist' as const, id, label: playlist.name }
  const customVolumes = profile ? Object.keys(profile).length : 0
  const sortable = !filter

  const setSort = (sort: SortSpec) => void invoke('playlists.update', id, { sort })

  const reorder = (entryIds: number[], toIndex: number) => {
    if (!detail) return
    // Translate the visible drop index into a position in the full entry list.
    const target = rows[toIndex]?.entryId
    const full = target === undefined ? detail.entries.length : detail.entries.findIndex((e) => e.entryId === target)
    void invoke('playlists.moveEntries', id, entryIds, full < 0 ? detail.entries.length : full).catch((err) => toast(errorMessage(err), 'error'))
  }

  const remove = (entryIds: number[]) => {
    void invoke('playlists.removeEntries', id, entryIds).then(() =>
      toast(entryIds.length === 1 ? t('Removed from “{name}”', { name: playlist.name }) : t('Removed {n} tracks from “{name}”', { n: entryIds.length, name: playlist.name }))
    )
  }

  const dropTracks = (trackIds: number[], index: number) => {
    const target = rows[index]?.entryId
    const full = target === undefined || !detail ? undefined : detail.entries.findIndex((e) => e.entryId === target)
    void invoke('playlists.addTracks', id, trackIds, full === undefined || full < 0 ? undefined : full).then((n) =>
      toast(n ? t('Added {n} to “{name}”', { n: n === 1 ? t('1 track') : t('{n} tracks', { n }), name: playlist.name }) : t('Already in “{name}”', { name: playlist.name }))
    )
  }

  const resetProfile = async () => {
    const ok = await confirmDialog({
      title: t('Reset volumes in “{name}”?', { name: playlist.name }),
      message: t('All {n} track volumes set in this playlist are removed. Tracks fall back to their own volume or the default. Other playlists are not affected.', { n: customVolumes }),
      confirmLabel: t('Reset'),
      danger: true
    })
    if (ok) await invoke('volumes.resetPlaylistProfile', id)
  }

  return (
    <>
      <ViewHeader
        kicker={
          <>
            {playlist.kind === 'smart' && <Icon name="smart" size={12} />} {playlist.kind === 'smart' ? t('Smart playlist') : t('Playlist')}
          </>
        }
        title={playlist.name}
        art={
          playlist.hasArtwork ? (
            <Artwork id={null} src={playlistArtUrl(playlist.id, playlist.artworkVersion)} size={184} icon="playlist" />
          ) : (
            <Mosaic artworkIds={rows.slice(0, 40).map((r) => r.track.artworkId)} size={184} />
          )
        }
        meta={
          <>
            {rows.length ? summary(rows.map((r) => r.track)) : t('Empty')}
            {customVolumes > 0 && (
              <>
                {' · '}
                <button type="button" className="link-btn" onClick={() => void resetProfile()} data-tip={t('Reset this playlist’s volume profile')}>
                  {t('{n} custom volumes', { n: customVolumes })}
                </button>
              </>
            )}
          </>
        }
        actions={
          <>
            <PlayButtons disabled={!ids.length} onPlay={() => void player.playTracks(ids, 0, ctx, id)} onShuffle={() => void player.shufflePlay(ids, ctx, id)} />
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() =>
                openDialog((close) => (manual ? <PlaylistDialog playlist={playlist} onClose={close} /> : <SmartPlaylistDialog playlist={playlist} onClose={close} />))
              }
            >
              <Icon name={manual ? 'edit' : 'smart'} size={14} /> {manual ? t('Edit') : t('Edit rules')}
            </button>
            <button type="button" className="icon-btn" aria-label={t('More')} onClick={(e) => showMenu(e, playlistMenu(playlist, folders))}>
              <Icon name="more" size={16} />
            </button>
            <span className="spacer" />
            {rows.length > 0 && <FilterInput value={filter} onChange={setFilter} />}
          </>
        }
      >
        {playlist.description && <p className="vh-desc">{playlist.description}</p>}
      </ViewHeader>
      <PlaylistStatsStrip id={id} />
      {loading ? (
        <div className="empty">
          <span className="spinner" />
        </div>
      ) : (
        <TrackTable
          rows={tableRows}
          columns={['index', 'title', 'artist', 'album', 'volume', 'duration', 'plays', 'favorite']}
          context={ctx}
          playlistId={id}
          scrollRef={scrollRef}
          sort={playlist.sort}
          onSort={sortable ? setSort : undefined}
          onReorder={manual && sortable && playlist.sort.field === 'manual' ? reorder : undefined}
          onRemove={manual ? remove : undefined}
          onDropTracks={manual ? dropTracks : undefined}
          empty={
            filter ? (
              <div className="empty">
                <p>{t('No tracks match “{q}”.', { q: filter })}</p>
              </div>
            ) : manual ? (
              <Empty icon="playlist" title={t('This playlist is empty')}>
                {t('Drag tracks here, or use “Add to playlist” on any track.')}
              </Empty>
            ) : (
              <Empty icon="smart" title={t('No tracks match these rules')} />
            )
          }
        />
      )}
    </>
  )
}

export function PlaylistView({ id }: { id: number }): ReactNode {
  return (
    <View key={id}>
      <PlaylistBody id={id} />
    </View>
  )
}
