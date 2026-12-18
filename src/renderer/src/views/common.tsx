/** Building blocks shared by the views. */
import { createContext, useContext, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { sortTracks } from '@shared/smart'
import type { PlayContext, SortSpec, Track } from '@shared/types'
import { player } from '../audio/player'
import { formatDuration } from '../lib/format'
import { matchesAll, searchTerms } from '../lib/text'
import { searchText } from '../state/library'
import { useUi } from '../state/ui'
import { t, locale } from '../i18n'
import { Icon } from '../components/Icon'
import { TrackTable, type ColumnId, type TrackRow } from '../components/TrackTable'

const ScrollCtx = createContext<RefObject<HTMLDivElement | null> | null>(null)

export function useViewScroll(): RefObject<HTMLDivElement | null> {
  const ctx = useContext(ScrollCtx)
  if (!ctx) throw new Error('useViewScroll outside <View>')
  return ctx
}

/** The scroll container of a view. Everything inside scrolls together (header and list). */
export function View({ children, className }: { children: ReactNode; className?: string }): ReactNode {
  const ref = useRef<HTMLDivElement>(null)
  return (
    <ScrollCtx.Provider value={ref}>
      <div ref={ref} className={`view ${className ?? ''}`}>
        {children}
      </div>
    </ScrollCtx.Provider>
  )
}

export function ViewHeader({
  kicker,
  title,
  meta,
  art,
  actions,
  children,
  compact
}: {
  kicker?: ReactNode
  title: ReactNode
  meta?: ReactNode
  art?: ReactNode
  actions?: ReactNode
  children?: ReactNode
  compact?: boolean
}): ReactNode {
  return (
    <header className={`view-header ${art ? 'with-art' : ''} ${compact ? 'compact' : ''}`}>
      {art && <div className="vh-art">{art}</div>}
      <div className="vh-text">
        {kicker && <div className="vh-kicker">{kicker}</div>}
        <h1 className="vh-title">{title}</h1>
        {meta && <div className="vh-meta">{meta}</div>}
        {children}
        {actions && <div className="vh-actions">{actions}</div>}
      </div>
    </header>
  )
}

export function PlayButtons({ onPlay, onShuffle, disabled }: { onPlay: () => void; onShuffle: () => void; disabled?: boolean }): ReactNode {
  return (
    <>
      <button type="button" className="btn btn-primary" disabled={disabled} onClick={onPlay}>
        <Icon name="play" size={13} /> {t('Play')}
      </button>
      <button type="button" className="btn" disabled={disabled} onClick={onShuffle}>
        <Icon name="shuffle" size={14} /> {t('Shuffle')}
      </button>
    </>
  )
}

export function FilterInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }): ReactNode {
  return (
    <div className="search-input filter-input">
      <Icon name="filter" size={13} />
      <input
        className="input"
        value={value}
        placeholder={placeholder ?? t('Filter')}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onChange('')
        }}
      />
      {value && (
        <button type="button" className="icon-btn sm clear" aria-label={t('Clear filter')} onClick={() => onChange('')}>
          <Icon name="close" size={12} />
        </button>
      )}
    </div>
  )
}

export function summary(tracks: Track[]): string {
  const ms = tracks.reduce((a, x) => a + x.durationMs, 0)
  return `${tracks.length === 1 ? t('1 track') : t('{n} tracks', { n: tracks.length.toLocaleString(locale()) })} · ${formatDuration(ms)}`
}

export function useSort(view: string, fallback: SortSpec): [SortSpec, (s: SortSpec) => void] {
  const sort = useUi((s) => s.sorts[view]) ?? fallback
  const setSort = useUi((s) => s.setSort)
  return [sort, (s) => setSort(view, s)]
}

export function filterTracks(tracks: Track[], query: string): Track[] {
  const terms = searchTerms(query)
  if (!terms.length) return tracks
  return tracks.filter((x) => matchesAll(searchText(x), terms))
}

/** A complete list view: header with play / shuffle / filter, then the sortable track table. */
export function TrackListView({
  viewKey,
  kicker,
  title,
  tracks,
  columns,
  context,
  defaultSort,
  empty,
  art,
  meta,
  extraActions,
  indexMode
}: {
  viewKey: string
  kicker?: ReactNode
  title: ReactNode
  tracks: Track[]
  columns: ColumnId[]
  context: PlayContext
  defaultSort: SortSpec
  empty?: ReactNode
  art?: ReactNode
  meta?: ReactNode
  extraActions?: ReactNode
  indexMode?: 'position' | 'trackNo'
}): ReactNode {
  return (
    <View>
      <TrackListBody
        viewKey={viewKey}
        kicker={kicker}
        title={title}
        tracks={tracks}
        columns={columns}
        context={context}
        defaultSort={defaultSort}
        empty={empty}
        art={art}
        meta={meta}
        extraActions={extraActions}
        indexMode={indexMode}
      />
    </View>
  )
}

function TrackListBody(props: Parameters<typeof TrackListView>[0]): ReactNode {
  const scrollRef = useViewScroll()
  const [filter, setFilter] = useState('')
  const [sort, setSort] = useSort(props.viewKey, props.defaultSort)
  const rows: TrackRow[] = useMemo(() => {
    const sorted = sort.field === 'manual' ? props.tracks : sortTracks(props.tracks, sort)
    return filterTracks(sorted, filter).map((track) => ({ key: track.id, track }))
  }, [props.tracks, sort, filter])
  const ids = () => rows.map((r) => r.track.id)
  return (
    <>
      <ViewHeader
        kicker={props.kicker}
        title={props.title}
        art={props.art}
        meta={props.meta ?? (props.tracks.length ? summary(props.tracks) : undefined)}
        actions={
          <>
            <PlayButtons
              disabled={!rows.length}
              onPlay={() => void player.playTracks(ids(), 0, props.context)}
              onShuffle={() => void player.shufflePlay(ids(), props.context)}
            />
            {props.extraActions}
            <span className="spacer" />
            {props.tracks.length > 0 && <FilterInput value={filter} onChange={setFilter} />}
          </>
        }
      />
      <TrackTable
        rows={rows}
        columns={props.columns}
        context={props.context}
        scrollRef={scrollRef}
        sort={sort}
        onSort={setSort}
        indexMode={props.indexMode}
        empty={
          filter && props.tracks.length ? (
            <div className="empty">
              <p>{t('No tracks match “{q}”.', { q: filter })}</p>
            </div>
          ) : (
            props.empty
          )
        }
      />
    </>
  )
}
