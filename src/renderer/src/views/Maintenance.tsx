/** History, search, duplicates, missing files and recently deleted. */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { DuplicateGroup, PlayHistoryItem, Track } from '@shared/types'
import { player } from '../audio/player'
import { invoke, on } from '../lib/api'
import { codecLabel, formatBytes, formatDuration, formatRelative, formatTime } from '../lib/format'
import { fold, matchesAll, searchTerms } from '../lib/text'
import { getTrack, selectActiveTracks, selectAlbums, selectArtists, useLibrary } from '../state/library'
import { usePlaylists } from '../state/playlists'
import { useSettings } from '../state/settings'
import { errorMessage, navigate, toast } from '../state/ui'
import { t, locale } from '../i18n'
import { Artwork, Empty, IconButton } from '../components/ui'
import { Icon } from '../components/Icon'
import { confirmDialog, showMenu } from '../components/overlays'
import { TrackTable } from '../components/TrackTable'
import { relocate, trackMenu } from '../actions/tracks'
import { AlbumCard } from './Albums'
import { View, ViewHeader, useViewScroll } from './common'

/* ───────── history ───────── */

export function HistoryView(): ReactNode {
  const settings = useSettings()
  const [items, setItems] = useState<PlayHistoryItem[]>([])
  const [done, setDone] = useState(false)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async (reset: boolean) => {
    setLoading(true)
    try {
      const before = reset ? null : (items[items.length - 1]?.playId ?? null)
      const page = await invoke('stats.history', 100, before)
      setItems((cur) => (reset ? page : [...cur, ...page]))
      setDone(page.length < 100)
    } finally {
      setLoading(false)
    }
  }, [items])

  useEffect(() => {
    void load(true)
    const off = on('stats.changed', () => void load(true))
    return off
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const clear = async () => {
    const ok = await confirmDialog({
      title: t('Clear listening history?'),
      message: t('Every recorded play is deleted, and statistics start from zero. Your library and playlists are not affected.'),
      confirmLabel: t('Clear history'),
      danger: true
    })
    if (!ok) return
    await invoke('stats.reset')
    toast(t('History cleared'), 'success')
  }

  let lastDay = ''
  return (
    <View>
      <ViewHeader
        kicker={t('Library')}
        title={t('History')}
        meta={settings.privacy.recordHistory ? t('Every track you listened to, newest first') : t('History recording is turned off in Settings › Privacy')}
        actions={
          items.length > 0 ? (
            <button type="button" className="btn btn-ghost" onClick={() => void clear()}>
              <Icon name="trash" size={14} /> {t('Clear history…')}
            </button>
          ) : undefined
        }
      />
      {items.length === 0 && !loading ? (
        <Empty icon="history" title={t('Nothing here yet')}>
          {t('Tracks appear here once you have listened to them.')}
        </Empty>
      ) : (
        <div className="history">
          {items.map((h) => {
            const day = new Date(h.startedAt).toDateString()
            const header = day !== lastDay
            lastDay = day
            const tr = h.trackId !== null ? getTrack(h.trackId) : undefined
            return (
              <div key={h.playId}>
                {header && <div className="history-day">{new Date(h.startedAt).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div>}
                <div
                  className={`history-row ${tr ? '' : 'gone'}`}
                  onDoubleClick={() => tr && void player.playTracks([tr.id], 0, { type: 'history', id: null, label: t('History') })}
                  onContextMenu={(e) => tr && showMenu(e, trackMenu({ tracks: [tr], context: { type: 'history', id: null, label: t('History') } }))}
                >
                  <span className="history-time num">{new Date(h.startedAt).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}</span>
                  <Artwork id={h.artworkId} size={32} />
                  <div className="q-meta">
                    <span className="ellipsis q-title">{h.title}</span>
                    <span className="ellipsis q-sub">
                      {h.artist}
                      {h.playlistName ? ` · ${t('in {name}', { name: h.playlistName })}` : ''}
                    </span>
                  </div>
                  <span className="faint num" title={t('Time listened')}>
                    {formatTime(h.listenedMs)}
                  </span>
                  <span className={`badge ${h.completed ? 'accent' : ''}`}>{h.completed ? t('Completed') : h.counted ? t('Played') : t('Partial')}</span>
                </div>
              </div>
            )
          })}
          {!done && (
            <div className="row" style={{ justifyContent: 'center', padding: 16 }}>
              <button type="button" className="btn" disabled={loading} onClick={() => void load(false)}>
                {loading ? <span className="spinner" /> : null} {t('Load more')}
              </button>
            </div>
          )}
        </div>
      )}
    </View>
  )
}

/* ───────── search ───────── */

function SearchBody({ q }: { q: string }): ReactNode {
  const scrollRef = useViewScroll()
  const tracks = useLibrary(selectActiveTracks)
  const albums = useLibrary(selectAlbums)
  const artists = useLibrary(selectArtists)
  const playlists = usePlaylists((s) => s.snapshot.playlists)
  const terms = useMemo(() => searchTerms(q), [q])
  const { songs, albumHits, artistHits, playlistHits } = useMemo(() => {
    if (!terms.length) return { songs: [] as Track[], albumHits: [], artistHits: [], playlistHits: [] }
    const songs = tracks.filter((x) => matchesAll(fold(`${x.title} ${x.artist} ${x.album} ${x.albumArtist} ${x.genre} ${x.year ?? ''}`), terms))
    // Title matches first, then by play count.
    const titleHit = (x: Track) => (matchesAll(fold(x.title), terms) ? 1 : 0)
    songs.sort((a, b) => titleHit(b) - titleHit(a) || b.playCount - a.playCount)
    return {
      songs,
      albumHits: albums.filter((a) => matchesAll(fold(`${a.title} ${a.artist}`), terms)).slice(0, 12),
      artistHits: artists.filter((a) => matchesAll(fold(a.name), terms)).slice(0, 12),
      playlistHits: playlists.filter((p) => matchesAll(fold(`${p.name} ${p.description}`), terms)).slice(0, 12)
    }
  }, [terms, tracks, albums, artists, playlists])
  const nothing = !songs.length && !albumHits.length && !artistHits.length && !playlistHits.length
  return (
    <>
      <ViewHeader kicker={t('Search')} title={q ? `“${q}”` : t('Search')} meta={q ? t('{n} songs', { n: songs.length.toLocaleString(locale()) }) : undefined} />
      {!q ? (
        <Empty icon="search" title={t('Search your library')}>
          {t('Type in the search box above. Press Ctrl+F to jump to it.')}
        </Empty>
      ) : nothing ? (
        <Empty icon="search" title={t('No results for “{q}”', { q })} />
      ) : (
        <>
          {(artistHits.length > 0 || playlistHits.length > 0) && (
            <section className="section">
              <div className="chip-row">
                {artistHits.map((a) => (
                  <button key={`a${a.key}`} type="button" className="chip" onClick={() => navigate({ view: 'artist', key: a.key })}>
                    <Artwork id={a.artworkId} size={24} round icon="artist" />
                    {a.name}
                  </button>
                ))}
                {playlistHits.map((p) => (
                  <button key={`p${p.id}`} type="button" className="chip" onClick={() => navigate({ view: 'playlist', id: p.id })}>
                    <Icon name={p.kind === 'smart' ? 'smart' : 'playlist'} size={14} />
                    {p.name}
                  </button>
                ))}
              </div>
            </section>
          )}
          {albumHits.length > 0 && (
            <section className="section">
              <h2 className="section-title">{t('Albums')}</h2>
              <div className="card-row">
                {albumHits.map((a) => (
                  <AlbumCard key={a.key} a={a} width={140} />
                ))}
              </div>
            </section>
          )}
          {songs.length > 0 && (
            <section className="section">
              <h2 className="section-title">{t('Songs')}</h2>
              <TrackTable
                rows={songs.map((track) => ({ key: track.id, track }))}
                columns={['index', 'title', 'artist', 'album', 'duration', 'favorite']}
                context={{ type: 'search', id: q, label: t('Search: {q}', { q }) }}
                scrollRef={scrollRef}
              />
            </section>
          )}
        </>
      )}
    </>
  )
}

export function SearchView({ q }: { q: string }): ReactNode {
  return (
    <View>
      <SearchBody q={q} />
    </View>
  )
}

/* ───────── duplicates ───────── */

function FileFacts({ tr }: { tr: Track }): ReactNode {
  return (
    <span className="faint">
      {codecLabel(tr.codec, tr.container)}
      {tr.bitrate ? ` · ${Math.round(tr.bitrate / 1000)} kbps` : ''}
      {tr.sampleRate ? ` · ${(tr.sampleRate / 1000).toFixed(1)} kHz` : ''} · {formatBytes(tr.fileSize)} · {formatTime(tr.durationMs)} · {t('{n} plays', { n: tr.playCount })}
    </span>
  )
}

export function DuplicatesView(): ReactNode {
  const [groups, setGroups] = useState<DuplicateGroup[] | null>(null)
  const byId = useLibrary((s) => s.byId)
  const scan = useCallback(() => {
    setGroups(null)
    void invoke('library.findDuplicates').then(setGroups).catch((err) => {
      toast(errorMessage(err), 'error')
      setGroups([])
    })
  }, [])
  useEffect(scan, [scan])
  const live = useMemo(
    () => (groups ?? []).map((g) => ({ ...g, tracks: g.trackIds.map((id) => byId.get(id)).filter((x): x is Track => Boolean(x && x.deletedAt === null)) })).filter((g) => g.tracks.length > 1),
    [groups, byId]
  )
  return (
    <View>
      <ViewHeader
        kicker={t('Library tools')}
        title={t('Duplicates')}
        meta={groups ? t('{n} groups found', { n: live.length }) : t('Looking for duplicates…')}
        actions={
          <button type="button" className="btn" onClick={scan}>
            <Icon name="refresh" size={14} /> {t('Scan again')}
          </button>
        }
      />
      {!groups ? (
        <div className="empty">
          <span className="spinner" />
        </div>
      ) : live.length === 0 ? (
        <Empty icon="check" title={t('No duplicates found')}>
          {t('Resona compares file contents and matching title, artist and length.')}
        </Empty>
      ) : (
        <div className="maint-list">
          {live.map((g) => (
            <div key={g.key} className="maint-group">
              <div className="maint-group-head">
                <span className={`badge ${g.reason === 'identical-file' ? 'warn' : ''}`}>{g.reason === 'identical-file' ? t('Identical files') : t('Same song')}</span>
                <strong className="ellipsis">{g.tracks[0].title}</strong>
                <span className="muted ellipsis">{g.tracks[0].artist}</span>
              </div>
              {g.tracks.map((tr) => (
                <div key={tr.id} className="maint-row">
                  <div className="col" style={{ gap: 2, minWidth: 0, flex: 1 }}>
                    <span className="mono ellipsis" title={tr.path}>
                      {tr.path}
                    </span>
                    <FileFacts tr={tr} />
                  </div>
                  <IconButton icon="play" label={t('Play')} onClick={() => void player.playTracks([tr.id], 0, { type: 'library', id: null, label: t('Duplicates') })} />
                  <IconButton icon="folder" label={t('Show in folder')} onClick={() => void invoke('library.revealInFolder', tr.id)} />
                  <button type="button" className="btn btn-sm" onClick={() => void invoke('library.deleteTracks', [tr.id]).then(() => toast(t('Moved to Recently deleted')))}>
                    {t('Remove')}
                  </button>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </View>
  )
}

/* ───────── missing ───────── */

export function MissingView(): ReactNode {
  const tracks = useLibrary(selectActiveTracks)
  const missing = useMemo(() => tracks.filter((x) => x.missing), [tracks])
  const [checking, setChecking] = useState(false)
  const check = async () => {
    setChecking(true)
    try {
      const r = await invoke('library.checkMissing')
      toast(r.missing ? t('{n} files are missing', { n: r.missing }) : t('All {n} files were found', { n: r.checked }), r.missing ? 'info' : 'success')
    } finally {
      setChecking(false)
    }
  }
  return (
    <View>
      <ViewHeader
        kicker={t('Library tools')}
        title={t('Missing files')}
        meta={t('Tracks whose file was moved, renamed or deleted outside Resona')}
        actions={
          <>
            <button type="button" className="btn" disabled={checking} onClick={() => void check()}>
              {checking ? <span className="spinner" /> : <Icon name="refresh" size={14} />} {t('Check again')}
            </button>
            {missing.length > 0 && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={async () => {
                  const ok = await confirmDialog({
                    title: t('Remove {n} missing tracks?', { n: missing.length }),
                    message: t('They move to Recently deleted. Statistics for them are kept.'),
                    confirmLabel: t('Remove'),
                    danger: true
                  })
                  if (ok) await invoke('library.deleteTracks', missing.map((x) => x.id))
                }}
              >
                {t('Remove all')}
              </button>
            )}
          </>
        }
      />
      {missing.length === 0 ? (
        <Empty icon="check" title={t('No missing files')} />
      ) : (
        <div className="maint-list">
          {missing.map((tr) => (
            <div key={tr.id} className="maint-row">
              <Artwork id={tr.artworkId} size={32} />
              <div className="col" style={{ gap: 2, minWidth: 0, flex: 1 }}>
                <span className="ellipsis">
                  <strong>{tr.title}</strong> <span className="muted">{tr.artist}</span>
                </span>
                <span className="mono ellipsis faint" title={tr.path}>
                  {tr.path}
                </span>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => void relocate(tr)}>
                {t('Locate…')}
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => void invoke('library.deleteTracks', [tr.id])}>
                {t('Remove')}
              </button>
            </div>
          ))}
        </div>
      )}
    </View>
  )
}

/* ───────── recently deleted ───────── */

export function DeletedView(): ReactNode {
  const byId = useLibrary((s) => s.byId)
  const settings = useSettings()
  const deleted = useMemo(() => [...byId.values()].filter((x) => x.deletedAt !== null).sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0)), [byId])
  const purge = async (tracks: Track[]) => {
    let trash = false
    const ok = await confirmDialog({
      title: tracks.length === 1 ? t('Delete “{title}” permanently?', { title: tracks[0].title }) : t('Delete {n} tracks permanently?', { n: tracks.length }),
      message: (
        <div className="col" style={{ gap: 12 }}>
          <p>{t('They are removed from Resona with their statistics and playlist entries. This cannot be undone.')}</p>
          <label className="row" style={{ gap: 8 }}>
            <input type="checkbox" onChange={(e) => (trash = e.target.checked)} />
            {t('Also move the files to the Recycle Bin')}
          </label>
        </div>
      ),
      confirmLabel: t('Delete permanently'),
      danger: true
    })
    if (!ok) return
    try {
      const r = await invoke('library.purgeTracks', tracks.map((x) => x.id), trash)
      toast(
        r.trashErrors.length ? t('Deleted {n}; {e} file(s) could not be moved to the Recycle Bin', { n: r.purged, e: r.trashErrors.length }) : t('Deleted {n} track(s)', { n: r.purged }),
        r.trashErrors.length ? 'error' : 'success'
      )
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }
  return (
    <View>
      <ViewHeader
        kicker={t('Library tools')}
        title={t('Recently deleted')}
        meta={
          settings.privacy.purgeDeletedAfterDays > 0
            ? t('Tracks are deleted permanently {n} days after removal. Files on disk are never touched unless you choose so.', { n: settings.privacy.purgeDeletedAfterDays })
            : t('Removed tracks stay here until you delete them.')
        }
        actions={
          deleted.length > 0 ? (
            <>
              <button type="button" className="btn" onClick={() => void invoke('library.restoreTracks', deleted.map((x) => x.id))}>
                <Icon name="undo" size={14} /> {t('Restore all')}
              </button>
              <button type="button" className="btn btn-ghost btn-danger" onClick={() => void purge(deleted)}>
                {t('Delete all…')}
              </button>
            </>
          ) : undefined
        }
      />
      {deleted.length === 0 ? (
        <Empty icon="trash" title={t('Nothing here')} />
      ) : (
        <div className="maint-list">
          {deleted.map((tr) => (
            <div key={tr.id} className="maint-row">
              <Artwork id={tr.artworkId} size={32} />
              <div className="col" style={{ gap: 2, minWidth: 0, flex: 1 }}>
                <span className="ellipsis">
                  <strong>{tr.title}</strong> <span className="muted">{tr.artist}</span>
                </span>
                <span className="faint">
                  {t('Removed {when}', { when: formatRelative(tr.deletedAt ?? 0) })} · {formatDuration(tr.durationMs)}
                </span>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => void invoke('library.restoreTracks', [tr.id])}>
                {t('Restore')}
              </button>
              <button type="button" className="btn btn-sm btn-ghost btn-danger" onClick={() => void purge([tr])}>
                {t('Delete…')}
              </button>
            </div>
          ))}
        </div>
      )}
    </View>
  )
}
