/**
 * Virtualised track list used by every view. Handles selection (click, Ctrl/Shift, keyboard), playback,
 * context menus, sorting, drag to playlists/queue, drag-reordering of manual playlists, and the volume column.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { formatPercent, resolveVolume } from '@shared/audio'
import type { PlayContext, SortField, SortSpec, Track } from '@shared/types'
import { player, usePlayer } from '../audio/player'
import { codecLabel, formatDate, formatHours, formatRelative, formatTime } from '../lib/format'
import { albumKeyOf, artistKeyOf } from '../state/library'
import { usePlaylists } from '../state/playlists'
import { useSettings } from '../state/settings'
import { navigate } from '../state/ui'
import { t } from '../i18n'
import { Icon } from './Icon'
import { Artwork } from './ui'
import { deleteFromLibrary, isTrackDrag, openTrackMenu, readTrackDrag, setTrackDrag } from '../actions/tracks'
import { invoke } from '../lib/api'
import { VolumePopover } from './VolumePopover'

export type ColumnId =
  | 'index'
  | 'title'
  | 'artist'
  | 'album'
  | 'genre'
  | 'year'
  | 'duration'
  | 'plays'
  | 'listened'
  | 'lastPlayed'
  | 'added'
  | 'volume'
  | 'format'
  | 'loudness'
  | 'favorite'

export interface TrackRow {
  /** Stable key: playlist entry id in manual playlists, track id elsewhere. */
  key: number
  track: Track
}

interface ColumnDef {
  label: string
  width: string
  align?: 'right' | 'center'
  sort?: SortField
  /** Default direction when first clicked. */
  dir?: 'asc' | 'desc'
}

const COLUMNS: Record<ColumnId, ColumnDef> = {
  index: { label: '#', width: '44px', align: 'right' },
  favorite: { label: '', width: '28px', align: 'center' },
  title: { label: 'Title', width: 'minmax(180px, 3fr)', sort: 'title', dir: 'asc' },
  artist: { label: 'Artist', width: 'minmax(110px, 2fr)', sort: 'artist', dir: 'asc' },
  album: { label: 'Album', width: 'minmax(110px, 2fr)', sort: 'album', dir: 'asc' },
  genre: { label: 'Genre', width: 'minmax(80px, 1fr)', sort: 'genre', dir: 'asc' },
  year: { label: 'Year', width: '56px', align: 'right', sort: 'year', dir: 'desc' },
  duration: { label: 'Time', width: '60px', align: 'right', sort: 'duration', dir: 'desc' },
  plays: { label: 'Plays', width: '56px', align: 'right', sort: 'playCount', dir: 'desc' },
  listened: { label: 'Listened', width: '76px', align: 'right', sort: 'listenedMs', dir: 'desc' },
  lastPlayed: { label: 'Last played', width: '104px', align: 'right', sort: 'lastPlayedAt', dir: 'desc' },
  added: { label: 'Added', width: '96px', align: 'right', sort: 'addedAt', dir: 'desc' },
  volume: { label: 'Volume', width: '68px', align: 'right' },
  format: { label: 'Format', width: '96px' },
  loudness: { label: 'Loudness', width: '76px', align: 'right' }
}

export interface TrackTableProps {
  rows: TrackRow[]
  columns: ColumnId[]
  context: PlayContext
  scrollRef: RefObject<HTMLDivElement | null>
  /** Playlist whose volume profile applies (and whose id goes into the queue). */
  playlistId?: number | null
  sort?: SortSpec | null
  onSort?: (s: SortSpec) => void
  /** Manual-order playlists: rows can be dragged to reorder. */
  onReorder?: (keys: number[], toIndex: number) => void
  /** Remove rows from the list's container (playlist). */
  onRemove?: (keys: number[]) => void
  /** Accept tracks dropped from elsewhere (e.g. into a playlist), at an index. */
  onDropTracks?: (trackIds: number[], index: number) => void
  indexMode?: 'position' | 'trackNo'
  empty?: ReactNode
  /** Used by the table's keyboard handler for "Play" (Enter). */
  autoFocus?: boolean
}

const PlayingBars = memo(function PlayingBars({ playing }: { playing: boolean }) {
  return (
    <span className={`eq-bars ${playing ? 'playing' : ''}`} aria-label={t('Now playing')}>
      <i />
      <i />
      <i />
    </span>
  )
})

export function TrackTable(props: TrackTableProps): ReactNode {
  const { rows, columns, context, scrollRef, playlistId = null, sort, onSort, onReorder, onRemove, onDropTracks, indexMode = 'position' } = props
  const settings = useSettings()
  const listRef = useRef<HTMLDivElement>(null)
  const [offset, setOffset] = useState(0)
  const rowH = settings.interface.compact ? 28 : 34
  const showArt = settings.interface.artworkInLists

  const [selected, setSelected] = useState<Set<number>>(new Set())
  const anchor = useRef<number | null>(null)
  const [focusIdx, setFocusIdx] = useState(-1)
  const [dropIndex, setDropIndex] = useState<number | null>(null)
  const [volPop, setVolPop] = useState<{ trackId: number; anchor: DOMRect } | null>(null)
  const openVolume = useCallback((trackId: number, anchor: DOMRect) => setVolPop({ trackId, anchor }), [])

  const currentTrackId = usePlayer((s) => (s.index >= 0 ? (s.queue[s.index]?.trackId ?? null) : null))
  const currentPlaylistId = usePlayer((s) => (s.index >= 0 ? (s.queue[s.index]?.playlistId ?? null) : null))
  const isPlaying = usePlayer((s) => s.playing)
  const profile = usePlaylists((s) => (playlistId != null ? s.profiles.get(playlistId) : undefined))

  // Drop selection entries that disappeared.
  useEffect(() => {
    setSelected((sel) => {
      if (!sel.size) return sel
      const keys = new Set(rows.map((r) => r.key))
      const next = new Set([...sel].filter((k) => keys.has(k)))
      return next.size === sel.size ? sel : next
    })
  }, [rows])

  // A plain effect: the parent view attaches its scroll ref only after children's layout effects have run.
  useEffect(() => {
    const el = listRef.current
    const scroller = scrollRef.current
    if (!el || !scroller) return
    const measure = () => {
      const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
      setOffset((o) => (Math.abs(o - top) > 0.5 ? top : o))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(scroller)
    if (scroller.firstElementChild) ro.observe(scroller.firstElementChild)
    return () => ro.disconnect()
  }, [scrollRef])

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowH,
    overscan: 14,
    scrollMargin: offset,
    getItemKey: (i) => rows[i]?.key ?? i
  })

  useEffect(() => virtualizer.measure(), [rowH, virtualizer])

  const gridTemplate = useMemo(() => [...columns.map((c) => COLUMNS[c].width), '34px'].join(' '), [columns])

  const play = useCallback(
    (index: number) => {
      void player.playTracks(
        rows.map((r) => r.track.id),
        index,
        context,
        playlistId
      )
    },
    [rows, context, playlistId]
  )

  const selectedRows = useCallback(() => rows.filter((r) => selected.has(r.key)), [rows, selected])

  const onRowMouseDown = useCallback(
    (e: React.MouseEvent, index: number) => {
      const key = rows[index].key
      if (e.button === 2) {
        if (!selected.has(key)) {
          setSelected(new Set([key]))
          anchor.current = index
        }
        setFocusIdx(index)
        return
      }
      if (e.button !== 0) return
      if (e.shiftKey && anchor.current !== null) {
        const [a, b] = [Math.min(anchor.current, index), Math.max(anchor.current, index)]
        const next = new Set(e.ctrlKey || e.metaKey ? selected : [])
        for (let i = a; i <= b; i++) next.add(rows[i].key)
        setSelected(next)
      } else if (e.ctrlKey || e.metaKey) {
        const next = new Set(selected)
        if (next.has(key)) next.delete(key)
        else next.add(key)
        setSelected(next)
        anchor.current = index
      } else if (!selected.has(key) || selected.size === 1) {
        setSelected(new Set([key]))
        anchor.current = index
      }
      setFocusIdx(index)
    },
    [rows, selected]
  )

  const onRowClick = useCallback(
    (e: React.MouseEvent, index: number) => {
      // Plain click on an already multi-selected row collapses the selection (after a possible drag).
      if (!e.shiftKey && !e.ctrlKey && !e.metaKey && selected.size > 1) {
        setSelected(new Set([rows[index].key]))
        anchor.current = index
      }
    },
    [rows, selected]
  )

  const menuFor = useCallback(
    (e: React.MouseEvent, index: number) => {
      const key = rows[index].key
      const sel = selected.has(key) ? selectedRows() : [rows[index]]
      const tracks = sel.map((r) => r.track)
      openTrackMenu(e, {
        tracks,
        context,
        playlistId,
        onPlay: () => {
          if (sel.length === 1) play(index)
          else void player.playTracks(tracks.map((x) => x.id), 0, context, playlistId)
        },
        onRemove: onRemove ? () => onRemove(sel.map((r) => r.key)) : undefined
      })
    },
    [rows, selected, selectedRows, context, playlistId, play, onRemove]
  )

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!rows.length) return
    const tag = (e.target as HTMLElement).tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA') return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End' || e.key === 'PageDown' || e.key === 'PageUp') {
      e.preventDefault()
      const page = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? 400) / rowH) - 1)
      let next = focusIdx
      if (e.key === 'ArrowDown') next = Math.min(rows.length - 1, focusIdx + 1)
      else if (e.key === 'ArrowUp') next = Math.max(0, focusIdx < 0 ? 0 : focusIdx - 1)
      else if (e.key === 'Home') next = 0
      else if (e.key === 'End') next = rows.length - 1
      else if (e.key === 'PageDown') next = Math.min(rows.length - 1, focusIdx + page)
      else next = Math.max(0, focusIdx - page)
      if (e.shiftKey && anchor.current !== null) {
        const [a, b] = [Math.min(anchor.current, next), Math.max(anchor.current, next)]
        const sel = new Set<number>()
        for (let i = a; i <= b; i++) sel.add(rows[i].key)
        setSelected(sel)
      } else {
        setSelected(new Set([rows[next].key]))
        anchor.current = next
      }
      setFocusIdx(next)
      virtualizer.scrollToIndex(next, { align: 'auto' })
    } else if (e.key === 'Enter' && focusIdx >= 0) {
      e.preventDefault()
      play(focusIdx)
    } else if ((e.key === 'a' || e.key === 'A') && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      setSelected(new Set(rows.map((r) => r.key)))
    } else if (e.key === 'Delete' && selected.size) {
      e.preventDefault()
      const sel = selectedRows()
      if (onRemove) onRemove(sel.map((r) => r.key))
      else void deleteFromLibrary(sel.map((r) => r.track))
    } else if (e.key === 'Escape' && selected.size) {
      setSelected(new Set())
    } else if (e.key === 'ContextMenu' && focusIdx >= 0) {
      e.preventDefault()
      const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${focusIdx}"]`)
      const r = el?.getBoundingClientRect()
      if (r) menuFor({ clientX: r.left + 40, clientY: r.bottom, preventDefault() {}, stopPropagation() {} } as unknown as React.MouseEvent, focusIdx)
    }
  }

  const onDragStart = (e: React.DragEvent, index: number) => {
    const key = rows[index].key
    const sel = selected.has(key) ? selectedRows() : [rows[index]]
    if (!selected.has(key)) setSelected(new Set([key]))
    setTrackDrag(
      e,
      {
        trackIds: sel.map((r) => r.track.id),
        entryIds: onReorder ? sel.map((r) => r.key) : undefined,
        sourcePlaylistId: playlistId
      },
      sel.length === 1 ? `${sel[0].track.title}` : t('{n} tracks', { n: sel.length })
    )
  }

  const canDrop = Boolean(onReorder || onDropTracks)
  const dropIndexAt = (e: React.DragEvent) => {
    const r = listRef.current?.getBoundingClientRect()
    if (!r) return 0
    return Math.max(0, Math.min(rows.length, Math.round((e.clientY - r.top) / rowH)))
  }

  const onDragOver = (e: React.DragEvent) => {
    if (!canDrop || !isTrackDrag(e)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = onReorder ? 'move' : 'copy'
    setDropIndex(dropIndexAt(e))
  }

  const onDrop = (e: React.DragEvent) => {
    setDropIndex(null)
    const payload = readTrackDrag(e)
    if (!payload) return
    e.preventDefault()
    const idx = dropIndexAt(e)
    if (onReorder && payload.entryIds && payload.sourcePlaylistId === playlistId) onReorder(payload.entryIds, idx)
    else onDropTracks?.(payload.trackIds, idx)
  }

  const headerClick = (col: ColumnId) => {
    const def = COLUMNS[col]
    if (!onSort) return
    if (col === 'index' && sort && sort.field !== 'manual') {
      onSort({ field: 'manual', dir: 'asc' })
      return
    }
    if (!def.sort) return
    if (sort?.field === def.sort) onSort({ field: def.sort, dir: sort.dir === 'asc' ? 'desc' : 'asc' })
    else onSort({ field: def.sort, dir: def.dir ?? 'asc' })
  }

  const items = virtualizer.getVirtualItems()
  const total = virtualizer.getTotalSize()

  if (!rows.length && props.empty) return <>{props.empty}</>

  return (
    <div className="tt" style={{ ['--tt-cols' as string]: gridTemplate, ['--row-h' as string]: `${rowH}px` }}>
      <div className="tt-head" role="row">
        {columns.map((c) => {
          const def = COLUMNS[c]
          const sortable = Boolean(onSort && (def.sort || (c === 'index' && sort)))
          const active = sort && def.sort === sort.field
          return (
            <div
              key={c}
              role="columnheader"
              className={`tt-h ${def.align ?? ''} ${sortable ? 'sortable' : ''} ${active ? 'active' : ''}`}
              onClick={() => sortable && headerClick(c)}
              aria-sort={active ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : undefined}
            >
              {c === 'favorite' ? <Icon name="heart" size={12} /> : t(def.label)}
              {active && <Icon name={sort!.dir === 'asc' ? 'chevron-up' : 'chevron-down'} size={11} />}
            </div>
          )
        })}
        <div />
      </div>
      <div
        ref={listRef}
        className="tt-body"
        role="grid"
        aria-rowcount={rows.length}
        aria-multiselectable="true"
        tabIndex={0}
        style={{ height: total }}
        onKeyDown={onKeyDown}
        onDragOver={onDragOver}
        onDragLeave={(e) => {
          if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropIndex(null)
        }}
        onDrop={onDrop}
      >
        {items.map((vi) => {
          const row = rows[vi.index]
          if (!row) return null
          const tr = row.track
          const isCurrent = tr.id === currentTrackId && (playlistId === null || currentPlaylistId === playlistId || currentPlaylistId === null)
          return (
            <Row
              key={vi.key}
              index={vi.index}
              top={vi.start - offset}
              row={row}
              columns={columns}
              selected={selected.has(row.key)}
              focused={focusIdx === vi.index}
              current={isCurrent}
              playing={isCurrent && isPlaying}
              showArt={showArt}
              indexMode={indexMode}
              playlistId={playlistId}
              profileVolume={profile ? profile[tr.id] : undefined}
              defaultVolume={settings.playback.defaultVolume}
              onMouseDown={onRowMouseDown}
              onClick={onRowClick}
              onDoubleClick={play}
              onContextMenu={menuFor}
              onDragStart={onDragStart}
              onVolume={openVolume}
            />
          )
        })}
        {dropIndex !== null && <div className="drop-line" style={{ top: dropIndex * rowH - 1 }} />}
      </div>
      {volPop && <VolumePopover anchor={volPop.anchor} trackId={volPop.trackId} playlistId={playlistId} onClose={() => setVolPop(null)} />}
    </div>
  )
}

interface RowProps {
  index: number
  top: number
  row: TrackRow
  columns: ColumnId[]
  selected: boolean
  focused: boolean
  current: boolean
  playing: boolean
  showArt: boolean
  indexMode: 'position' | 'trackNo'
  playlistId: number | null
  profileVolume: number | undefined
  defaultVolume: number
  onMouseDown: (e: React.MouseEvent, index: number) => void
  onClick: (e: React.MouseEvent, index: number) => void
  onDoubleClick: (index: number) => void
  onContextMenu: (e: React.MouseEvent, index: number) => void
  onDragStart: (e: React.DragEvent, index: number) => void
  onVolume: (trackId: number, anchor: DOMRect) => void
}

const Row = memo(function Row(p: RowProps): ReactNode {
  const tr = p.row.track
  const cls = `tt-row ${p.selected ? 'selected' : ''} ${p.focused ? 'focused' : ''} ${p.current ? 'current' : ''} ${tr.missing ? 'missing' : ''}`
  return (
    <div
      className={cls}
      role="row"
      aria-selected={p.selected}
      data-index={p.index}
      style={{ transform: `translateY(${p.top}px)` }}
      draggable
      onMouseDown={(e) => p.onMouseDown(e, p.index)}
      onClick={(e) => p.onClick(e, p.index)}
      onDoubleClick={() => p.onDoubleClick(p.index)}
      onContextMenu={(e) => p.onContextMenu(e, p.index)}
      onDragStart={(e) => p.onDragStart(e, p.index)}
    >
      {p.columns.map((c) => (
        <Cell key={c} col={c} p={p} />
      ))}
      <div className="tt-c center tt-more">
        <button
          type="button"
          className="icon-btn sm"
          aria-label={t('More')}
          tabIndex={-1}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation()
            p.onContextMenu(e, p.index)
          }}
        >
          <Icon name="more" size={14} />
        </button>
      </div>
    </div>
  )
})

function Cell({ col, p }: { col: ColumnId; p: RowProps }): ReactNode {
  const tr = p.row.track
  const align = COLUMNS[col].align ?? ''
  switch (col) {
    case 'index':
      return (
        <div className={`tt-c ${align} tt-index num`}>
          {p.current ? (
            <PlayingBars playing={p.playing} />
          ) : (
            <>
              <span className="tt-num">{p.indexMode === 'trackNo' ? (tr.trackNo ?? '') : p.index + 1}</span>
              <button
                type="button"
                className="tt-play"
                aria-label={t('Play')}
                tabIndex={-1}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  p.onDoubleClick(p.index)
                }}
              >
                <Icon name="play" size={12} />
              </button>
            </>
          )}
        </div>
      )
    case 'favorite':
      return (
        <div className="tt-c center">
          <button
            type="button"
            className={`tt-fav ${tr.favorite ? 'on' : ''}`}
            aria-label={tr.favorite ? t('Remove from favorites') : t('Add to favorites')}
            aria-pressed={tr.favorite}
            tabIndex={-1}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              void invoke('library.setFavorite', [tr.id], !tr.favorite)
            }}
          >
            <Icon name={tr.favorite ? 'heart-filled' : 'heart'} size={13} />
          </button>
        </div>
      )
    case 'title':
      return (
        <div className="tt-c tt-title">
          {p.showArt && <Artwork id={tr.artworkId} size={24} />}
          <span className="ellipsis">{tr.title}</span>
          {tr.isVideo && <Icon name="video" size={12} className="tt-flag" />}
          {tr.missing && <span className="badge danger">{t('Missing')}</span>}
        </div>
      )
    case 'artist':
      return (
        <div className="tt-c">
          <span
            className="ellipsis tt-link"
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => {
              if (e.ctrlKey || e.shiftKey || !tr.artist) return
              if (p.selected) {
                e.stopPropagation()
                navigate({ view: 'artist', key: artistKeyOf(tr.artist) })
              }
            }}
          >
            {tr.artist || <span className="faint">{t('Unknown artist')}</span>}
          </span>
        </div>
      )
    case 'album':
      return (
        <div className="tt-c">
          <span
            className="ellipsis tt-link"
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => {
              if (e.ctrlKey || e.shiftKey || !tr.album) return
              if (p.selected) {
                e.stopPropagation()
                navigate({ view: 'album', key: albumKeyOf(tr) })
              }
            }}
          >
            {tr.album || <span className="faint">—</span>}
          </span>
        </div>
      )
    case 'genre':
      return (
        <div className="tt-c">
          <span className="ellipsis muted">{tr.genre}</span>
        </div>
      )
    case 'year':
      return <div className={`tt-c ${align} num muted`}>{tr.year ?? ''}</div>
    case 'duration':
      return <div className={`tt-c ${align} num muted`}>{tr.durationMs ? formatTime(tr.durationMs) : '—'}</div>
    case 'plays':
      return <div className={`tt-c ${align} num muted`}>{tr.playCount || ''}</div>
    case 'listened':
      return <div className={`tt-c ${align} num muted`}>{tr.listenedMs >= 60000 ? formatHours(tr.listenedMs) : ''}</div>
    case 'lastPlayed':
      return <div className={`tt-c ${align} muted`}>{tr.lastPlayedAt ? formatRelative(tr.lastPlayedAt) : ''}</div>
    case 'added':
      return <div className={`tt-c ${align} muted num`}>{formatDate(tr.addedAt)}</div>
    case 'format':
      return (
        <div className="tt-c">
          <span className="ellipsis faint">{codecLabel(tr.codec, tr.container)}</span>
        </div>
      )
    case 'loudness':
      return (
        <div className={`tt-c ${align} num faint`} title={tr.analysisError ?? undefined}>
          {tr.loudness ? `${tr.loudness.integrated.toFixed(1)}` : tr.analysisError ? '!' : ''}
        </div>
      )
    case 'volume': {
      const v = resolveVolume({
        playlistVolume: p.playlistId != null ? p.profileVolume : null,
        trackVolume: tr.volume,
        defaultVolume: p.defaultVolume
      })
      const explicit = p.playlistId != null ? v.source === 'playlist' : v.source === 'track'
      return (
        <div className={`tt-c ${align}`}>
          <button
            type="button"
            className={`tt-vol num ${explicit ? 'set' : ''}`}
            tabIndex={-1}
            title={
              v.source === 'playlist'
                ? t('Set for this playlist')
                : v.source === 'track'
                  ? t('Track volume (used where a playlist has no setting)')
                  : t('Default volume')
            }
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              p.onVolume(tr.id, (e.currentTarget as HTMLElement).getBoundingClientRect())
            }}
          >
            {formatPercent(v.volume)}
          </button>
        </div>
      )
    }
  }
}
