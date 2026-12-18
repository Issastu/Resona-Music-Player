import { useMemo, useState, type ReactNode } from 'react'
import type { Track } from '@shared/types'
import { player } from '../audio/player'
import { formatDuration } from '../lib/format'
import { fold } from '../lib/text'
import { artistKeyOf, getTrack, selectActiveTracks, selectAlbums, selectArtists, selectGenres, useLibrary, type Album } from '../state/library'
import { navigate, type MenuItem } from '../state/ui'
import { t, locale } from '../i18n'
import { Artwork, Empty } from '../components/ui'
import { Icon } from '../components/Icon'
import { showMenu, openDialog } from '../components/overlays'
import { VirtualGrid } from '../components/VirtualGrid'
import { TrackTable } from '../components/TrackTable'
import { fetchArtwork, playlistSubmenu, chooseArtwork } from '../actions/tracks'
import { MetadataDialog } from '../dialogs/MetadataDialog'
import { FilterInput, PlayButtons, TrackListView, View, ViewHeader, summary, useViewScroll } from './common'
import { EmptyLibrary } from './Songs'

function tracksOf(ids: number[]): Track[] {
  return ids.map((id) => getTrack(id)).filter((x): x is Track => Boolean(x))
}

export function albumMenu(a: Album): MenuItem[] {
  const ctx = { type: 'album' as const, id: a.key, label: a.title }
  return [
    { label: t('Play'), icon: 'play', onSelect: () => void player.playTracks(a.trackIds, 0, ctx) },
    { label: t('Shuffle'), icon: 'shuffle', onSelect: () => void player.shufflePlay(a.trackIds, ctx) },
    { label: t('Play next'), icon: 'play-next', onSelect: () => player.playNext(a.trackIds) },
    { label: t('Add to queue'), icon: 'add-queue', onSelect: () => player.addToQueue(a.trackIds) },
    { label: t('Add to playlist'), icon: 'list-add', submenu: playlistSubmenu(a.trackIds) },
    { separator: true },
    { label: t('Go to artist'), icon: 'artist', onSelect: () => navigate({ view: 'artist', key: artistKeyOf(a.artist) }) },
    { label: t('Edit album info…'), icon: 'edit', onSelect: () => openDialog((close) => <MetadataDialog trackIds={a.trackIds} onClose={close} />) },
    { label: t('Choose artwork…'), icon: 'image', onSelect: () => void chooseArtwork(a.trackIds) },
    { label: t('Find artwork online'), icon: 'globe', onSelect: () => void fetchArtwork(a.trackIds) }
  ]
}

export function AlbumCard({ a, width }: { a: Album; width: number }): ReactNode {
  return (
    <div
      className="card"
      onClick={() => navigate({ view: 'album', key: a.key })}
      onDoubleClick={() => void player.playTracks(a.trackIds, 0, { type: 'album', id: a.key, label: a.title })}
      onContextMenu={(e) => showMenu(e, albumMenu(a))}
    >
      <div className="card-art">
        <Artwork id={a.artworkId} size={width} />
        <button
          type="button"
          className="card-play"
          aria-label={t('Play')}
          onClick={(e) => {
            e.stopPropagation()
            void player.playTracks(a.trackIds, 0, { type: 'album', id: a.key, label: a.title })
          }}
        >
          <Icon name="play" size={14} />
        </button>
      </div>
      <div className="card-title ellipsis" title={a.title}>
        {a.title}
      </div>
      <div className="card-sub ellipsis">
        {a.artist || t('Unknown artist')}
        {a.year ? ` · ${a.year}` : ''}
      </div>
    </div>
  )
}

type AlbumSort = 'title' | 'artist' | 'year' | 'added'

function AlbumsBody(): ReactNode {
  const scrollRef = useViewScroll()
  const albums = useLibrary(selectAlbums)
  const [filter, setFilter] = useState('')
  const [sort, setSort] = useState<AlbumSort>('title')
  const shown = useMemo(() => {
    const f = fold(filter.trim())
    let list = f ? albums.filter((a) => fold(`${a.title} ${a.artist} ${a.year ?? ''}`).includes(f)) : albums
    if (sort !== 'title') {
      list = [...list].sort((a, b) =>
        sort === 'artist' ? fold(a.artist).localeCompare(fold(b.artist)) : sort === 'year' ? (b.year ?? 0) - (a.year ?? 0) : b.addedAt - a.addedAt
      )
    }
    return list
  }, [albums, filter, sort])
  return (
    <>
      <ViewHeader
        title={t('Albums')}
        meta={albums.length ? t('{n} albums', { n: albums.length.toLocaleString(locale()) }) : undefined}
        actions={
          <>
            <select className="select" value={sort} onChange={(e) => setSort(e.target.value as AlbumSort)} aria-label={t('Sort')}>
              <option value="title">{t('Title')}</option>
              <option value="artist">{t('Artist')}</option>
              <option value="year">{t('Year')}</option>
              <option value="added">{t('Recently added')}</option>
            </select>
            <span className="spacer" />
            <FilterInput value={filter} onChange={setFilter} />
          </>
        }
      />
      {albums.length === 0 ? (
        <EmptyLibrary />
      ) : (
        <div className="view-pad">
          <VirtualGrid items={shown} scrollRef={scrollRef} getKey={(a) => a.key} render={(a, w) => <AlbumCard a={a} width={w} />} />
        </div>
      )}
    </>
  )
}

export function AlbumsView(): ReactNode {
  return (
    <View>
      <AlbumsBody />
    </View>
  )
}

function AlbumBody({ albumKey }: { albumKey: string }): ReactNode {
  const scrollRef = useViewScroll()
  const albums = useLibrary(selectAlbums)
  useLibrary((s) => s.version)
  const a = albums.find((x) => x.key === albumKey)
  const tracks = useMemo(() => (a ? tracksOf(a.trackIds) : []), [a])
  if (!a) return <Empty icon="album" title={t('Album not found')} />
  const ctx = { type: 'album' as const, id: a.key, label: a.title }
  const variousArtists = new Set(tracks.map((x) => x.artist)).size > 1
  return (
    <>
      <ViewHeader
        kicker={t('Album')}
        title={a.title}
        art={<Artwork id={a.artworkId} size={184} large />}
        meta={
          <>
            <button type="button" className="link-btn" onClick={() => navigate({ view: 'artist', key: artistKeyOf(a.artist) })}>
              {a.artist || t('Unknown artist')}
            </button>
            {a.year ? ` · ${a.year}` : ''}
            {a.genre ? ` · ${a.genre}` : ''} · {summary(tracks)}
          </>
        }
        actions={
          <>
            <PlayButtons onPlay={() => void player.playTracks(a.trackIds, 0, ctx)} onShuffle={() => void player.shufflePlay(a.trackIds, ctx)} />
            <button type="button" className="icon-btn" aria-label={t('More')} onClick={(e) => showMenu(e, albumMenu(a))}>
              <Icon name="more" size={16} />
            </button>
          </>
        }
      />
      <TrackTable
        rows={tracks.map((track) => ({ key: track.id, track }))}
        columns={variousArtists ? ['index', 'title', 'artist', 'duration', 'plays', 'favorite'] : ['index', 'title', 'duration', 'plays', 'favorite']}
        context={ctx}
        scrollRef={scrollRef}
        indexMode="trackNo"
      />
    </>
  )
}

export function AlbumView({ albumKey }: { albumKey: string }): ReactNode {
  return (
    <View key={albumKey}>
      <AlbumBody albumKey={albumKey} />
    </View>
  )
}

/* ───────── artists ───────── */

function ArtistsBody(): ReactNode {
  const scrollRef = useViewScroll()
  const artists = useLibrary(selectArtists)
  const [filter, setFilter] = useState('')
  const shown = useMemo(() => {
    const f = fold(filter.trim())
    return f ? artists.filter((a) => fold(a.name).includes(f)) : artists
  }, [artists, filter])
  return (
    <>
      <ViewHeader
        title={t('Artists')}
        meta={artists.length ? t('{n} artists', { n: artists.length.toLocaleString(locale()) }) : undefined}
        actions={
          <>
            <span className="spacer" />
            <FilterInput value={filter} onChange={setFilter} />
          </>
        }
      />
      {artists.length === 0 ? (
        <EmptyLibrary />
      ) : (
        <div className="view-pad">
          <VirtualGrid
            items={shown}
            scrollRef={scrollRef}
            minWidth={140}
            captionHeight={42}
            getKey={(a) => a.key}
            render={(a, w) => (
              <div
                className="card artist-card"
                onClick={() => navigate({ view: 'artist', key: a.key })}
                onDoubleClick={() => void player.playTracks(a.trackIds, 0, { type: 'artist', id: a.key, label: a.name })}
                onContextMenu={(e) =>
                  showMenu(e, [
                    { label: t('Play'), icon: 'play', onSelect: () => void player.playTracks(a.trackIds, 0, { type: 'artist', id: a.key, label: a.name }) },
                    { label: t('Shuffle'), icon: 'shuffle', onSelect: () => void player.shufflePlay(a.trackIds, { type: 'artist', id: a.key, label: a.name }) },
                    { label: t('Add to queue'), icon: 'add-queue', onSelect: () => player.addToQueue(a.trackIds) },
                    { label: t('Add to playlist'), icon: 'list-add', submenu: playlistSubmenu(a.trackIds) }
                  ])
                }
              >
                <Artwork id={a.artworkId} size={w} round icon="artist" />
                <div className="card-title ellipsis center">{a.name}</div>
                <div className="card-sub ellipsis center">
                  {a.albumKeys.size ? t('{n} albums', { n: a.albumKeys.size }) + ' · ' : ''}
                  {t('{n} tracks', { n: a.trackIds.length })}
                </div>
              </div>
            )}
          />
        </div>
      )}
    </>
  )
}

export function ArtistsView(): ReactNode {
  return (
    <View>
      <ArtistsBody />
    </View>
  )
}

function ArtistBody({ artistKey }: { artistKey: string }): ReactNode {
  const scrollRef = useViewScroll()
  const all = useLibrary(selectActiveTracks)
  const albums = useLibrary(selectAlbums)
  const tracks = useMemo(
    () => all.filter((x) => artistKeyOf(x.artist) === artistKey || (artistKey !== '' && x.albumArtist && artistKeyOf(x.albumArtist) === artistKey)),
    [all, artistKey]
  )
  const theirAlbums = useMemo(() => {
    const keys = new Set(albums.filter((a) => artistKeyOf(a.artist) === artistKey).map((a) => a.key))
    for (const x of tracks) for (const a of albums) if (a.trackIds.includes(x.id)) keys.add(a.key)
    return albums.filter((a) => keys.has(a.key)).sort((a, b) => (b.year ?? 0) - (a.year ?? 0))
  }, [albums, tracks, artistKey])
  const sorted = useMemo(
    () =>
      [...tracks].sort(
        (a, b) => fold(a.album).localeCompare(fold(b.album)) || (a.discNo ?? 1) - (b.discNo ?? 1) || (a.trackNo ?? 999) - (b.trackNo ?? 999)
      ),
    [tracks]
  )
  const top = useMemo(() => [...tracks].filter((x) => x.playCount > 0).sort((a, b) => b.playCount - a.playCount).slice(0, 5), [tracks])
  if (!tracks.length) return <Empty icon="artist" title={t('Artist not found')} />
  const name = tracks.find((x) => artistKeyOf(x.artist) === artistKey)?.artist || tracks[0].albumArtist || t('Unknown artist')
  const ctx = { type: 'artist' as const, id: artistKey, label: name }
  const listened = tracks.reduce((s, x) => s + x.listenedMs, 0)
  const art = theirAlbums.find((a) => a.artworkId)?.artworkId ?? tracks.find((x) => x.artworkId)?.artworkId
  const ids = sorted.map((x) => x.id)
  return (
    <>
      <ViewHeader
        kicker={t('Artist')}
        title={name}
        art={<Artwork id={art} size={164} large round icon="artist" />}
        meta={`${theirAlbums.length ? t('{n} albums', { n: theirAlbums.length }) + ' · ' : ''}${summary(tracks)}${
          listened >= 60000 ? ' · ' + t('{d} listened', { d: formatDuration(listened) }) : ''
        }`}
        actions={<PlayButtons onPlay={() => void player.playTracks(ids, 0, ctx)} onShuffle={() => void player.shufflePlay(ids, ctx)} />}
      />
      {top.length > 0 && (
        <section className="section">
          <h2 className="section-title">{t('Most played')}</h2>
          <TrackTable rows={top.map((track) => ({ key: track.id, track }))} columns={['index', 'title', 'album', 'plays', 'duration']} context={ctx} scrollRef={scrollRef} />
        </section>
      )}
      {theirAlbums.length > 0 && (
        <section className="section">
          <h2 className="section-title">{t('Albums')}</h2>
          <div className="card-row">
            {theirAlbums.map((a) => (
              <AlbumCard key={a.key} a={a} width={150} />
            ))}
          </div>
        </section>
      )}
      <section className="section">
        <h2 className="section-title">{t('All songs')}</h2>
        <TrackTable rows={sorted.map((track) => ({ key: track.id, track }))} columns={['index', 'title', 'album', 'year', 'duration', 'plays', 'favorite']} context={ctx} scrollRef={scrollRef} />
      </section>
    </>
  )
}

export function ArtistView({ artistKey }: { artistKey: string }): ReactNode {
  return (
    <View key={artistKey}>
      <ArtistBody artistKey={artistKey} />
    </View>
  )
}

/* ───────── genres ───────── */

export function GenresView(): ReactNode {
  const genres = useLibrary(selectGenres)
  return (
    <View>
      <ViewHeader title={t('Genres')} meta={genres.length ? t('{n} genres', { n: genres.length }) : undefined} />
      {genres.length === 0 ? (
        <EmptyLibrary />
      ) : (
        <div className="view-pad genre-grid">
          {genres.map((g) => (
            <button
              key={g.key}
              type="button"
              className="genre-tile"
              onClick={() => navigate({ view: 'genre', key: g.key })}
              onDoubleClick={() => void player.playTracks(g.trackIds, 0, { type: 'genre', id: g.key, label: g.name })}
            >
              <Artwork id={g.artworkId} size={44} />
              <span className="col" style={{ gap: 1, minWidth: 0, alignItems: 'flex-start' }}>
                <span className="ellipsis genre-name">{g.name}</span>
                <span className="faint">
                  {t('{n} tracks', { n: g.trackIds.length })} · {formatDuration(g.durationMs)}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </View>
  )
}

export function GenreView({ genreKey }: { genreKey: string }): ReactNode {
  const all = useLibrary(selectActiveTracks)
  const tracks = useMemo(() => all.filter((x) => fold(x.genre) === genreKey), [all, genreKey])
  const name = tracks[0]?.genre || t('No genre')
  return (
    <TrackListView
      key={genreKey}
      viewKey="genre"
      kicker={t('Genre')}
      title={name}
      tracks={tracks}
      columns={['index', 'title', 'artist', 'album', 'year', 'duration', 'favorite']}
      context={{ type: 'genre', id: genreKey, label: name }}
      defaultSort={{ field: 'artist', dir: 'asc' }}
      empty={<Empty icon="genre" title={t('No tracks in this genre')} />}
    />
  )
}
