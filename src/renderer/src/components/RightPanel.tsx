import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { effectiveDynamics, formatPercent } from '@shared/audio'
import type { Lyrics, QueueItem } from '@shared/types'
import { player, usePlayer } from '../audio/player'
import { invoke, on } from '../lib/api'
import { activeLine, parseLrc } from '../lib/lrc'
import { codecLabel, formatBytes, formatDateTime, formatDb, formatHours, formatRelative, formatTime } from '../lib/format'
import { useLibrary } from '../state/library'
import { usePlaylists } from '../state/playlists'
import { useSettings } from '../state/settings'
import { errorMessage, toast, useUi } from '../state/ui'
import { t } from '../i18n'
import { Icon } from './Icon'
import { Artwork, Empty, IconButton } from './ui'
import { openDialog, promptDialog } from './overlays'
import { isTrackDrag, openTrackMenu, readTrackDrag } from '../actions/tracks'
import { LyricsDialog } from '../dialogs/LyricsDialog'

const DND_QUEUE = 'application/x-resona-queue'

/* ───────────────────────── queue ───────────────────────── */

function QueueRow({
  item,
  index,
  top,
  onDragStartRow,
  dragging
}: {
  item: QueueItem
  index: number
  top: number
  onDragStartRow: (e: React.DragEvent, uid: string) => void
  dragging: boolean
}): ReactNode {
  const track = useLibrary((s) => s.byId.get(item.trackId))
  if (!track) return null
  return (
    <div
      className={`q-row ${dragging ? 'dragging' : ''}`}
      style={{ transform: `translateY(${top}px)` }}
      draggable
      onDragStart={(e) => onDragStartRow(e, item.uid)}
      onDoubleClick={() => void player.jumpTo(index)}
      onContextMenu={(e) =>
        openTrackMenu(e, {
          tracks: [track],
          context: usePlayer.getState().context ?? { type: 'queue', id: null, label: t('Queue') },
          playlistId: item.playlistId,
          onPlay: () => void player.jumpTo(index),
          extra: [{ label: t('Remove from queue'), icon: 'minus', onSelect: () => player.removeFromQueue([item.uid]) }]
        })
      }
    >
      <Artwork id={track.artworkId} size={32} />
      <div className="q-meta">
        <span className="ellipsis q-title">{track.title}</span>
        <span className="ellipsis q-sub">
          {item.manual && <span className="q-dot" title={t('Added by you')} />}
          {track.artist || t('Unknown artist')}
        </span>
      </div>
      <span className="q-time num">{formatTime(track.durationMs)}</span>
      <button type="button" className="icon-btn sm q-remove" aria-label={t('Remove from queue')} onClick={() => player.removeFromQueue([item.uid])}>
        <Icon name="close" size={12} />
      </button>
    </div>
  )
}

function QueuePanel(): ReactNode {
  const queue = usePlayer((s) => s.queue)
  const index = usePlayer((s) => s.index)
  const context = usePlayer((s) => s.context)
  const scrollRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [dropAt, setDropAt] = useState<number | null>(null)
  const [draggingUid, setDraggingUid] = useState<string | null>(null)
  const [showPlayed, setShowPlayed] = useState(false)
  const current = index >= 0 ? queue[index] : undefined
  const currentTrack = useLibrary((s) => (current ? s.byId.get(current.trackId) : undefined))
  const upcoming = useMemo(() => queue.slice(index + 1), [queue, index])
  const played = useMemo(() => (index > 0 ? queue.slice(0, index) : []), [queue, index])
  const rowH = 48
  const upcomingMs = useLibrary((s) => upcoming.reduce((a, q) => a + (s.byId.get(q.trackId)?.durationMs ?? 0), 0))

  const virtualizer = useVirtualizer({
    count: upcoming.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowH,
    overscan: 10,
    getItemKey: (i) => upcoming[i]?.uid ?? i
  })

  const dropIndexAt = (e: React.DragEvent) => {
    const r = listRef.current?.getBoundingClientRect()
    if (!r) return upcoming.length
    return Math.max(0, Math.min(upcoming.length, Math.round((e.clientY - r.top) / rowH)))
  }

  const onDrop = (e: React.DragEvent) => {
    const at = dropIndexAt(e)
    setDropAt(null)
    setDraggingUid(null)
    const uid = e.dataTransfer.getData(DND_QUEUE)
    if (uid) {
      e.preventDefault()
      player.moveQueueItems([uid], index + 1 + at)
      return
    }
    const payload = readTrackDrag(e)
    if (payload) {
      e.preventDefault()
      // Insert at the drop position as hand-queued items.
      const s = usePlayer.getState()
      if (s.index < 0) {
        player.addToQueue(payload.trackIds, payload.sourcePlaylistId ?? null)
        return
      }
      player.addToQueue(payload.trackIds, payload.sourcePlaylistId ?? null)
      const after = usePlayer.getState().queue
      const added = after.filter((q) => !s.queue.some((o) => o.uid === q.uid)).map((q) => q.uid)
      player.moveQueueItems(added, s.index + 1 + at)
    }
  }

  const saveAsPlaylist = async () => {
    const name = await promptDialog({ title: t('Save queue as playlist'), label: t('Name'), initial: context?.label ? t('{label} (queue)', { label: context.label }) : t('Queue'), confirmLabel: t('Save') })
    if (!name) return
    try {
      await player.saveQueueAsPlaylist(name)
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  if (!queue.length) {
    return (
      <Empty icon="queue" title={t('The queue is empty')}>
        {t('Play something, or use “Play next” and “Add to queue” on any track.')}
      </Empty>
    )
  }

  return (
    <div className="queue-panel">
      <div ref={scrollRef} className="panel-scroll">
        {played.length > 0 && (
          <button type="button" className="q-played-toggle" onClick={() => setShowPlayed((v) => !v)}>
            <Icon name={showPlayed ? 'chevron-down' : 'chevron-right'} size={12} />
            {t('{n} earlier in the queue', { n: played.length })}
          </button>
        )}
        {showPlayed &&
          played.map((q, i) => {
            const tr = useLibrary.getState().byId.get(q.trackId)
            if (!tr) return null
            return (
              <div key={q.uid} className="q-row static played" onDoubleClick={() => void player.jumpTo(i)}>
                <Artwork id={tr.artworkId} size={32} />
                <div className="q-meta">
                  <span className="ellipsis q-title">{tr.title}</span>
                  <span className="ellipsis q-sub">{tr.artist}</span>
                </div>
                <span className="q-time num">{formatTime(tr.durationMs)}</span>
              </div>
            )
          })}
        <div className="q-section">{t('Now playing')}</div>
        {currentTrack && (
          <div className="q-row static current">
            <Artwork id={currentTrack.artworkId} size={40} />
            <div className="q-meta">
              <span className="ellipsis q-title">{currentTrack.title}</span>
              <span className="ellipsis q-sub">{currentTrack.artist || t('Unknown artist')}</span>
            </div>
          </div>
        )}
        <div className="q-section row">
          <span className="ellipsis">{context ? t('Next from {label}', { label: context.label }) : t('Next up')}</span>
          <span className="spacer" />
          <span className="faint num">{upcoming.length ? `${upcoming.length} · ${formatHours(upcomingMs)}` : ''}</span>
        </div>
        <div
          ref={listRef}
          className="q-list"
          style={{ height: Math.max(virtualizer.getTotalSize(), 40) }}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes(DND_QUEUE) || isTrackDrag(e)) {
              e.preventDefault()
              e.dataTransfer.dropEffect = e.dataTransfer.types.includes(DND_QUEUE) ? 'move' : 'copy'
              setDropAt(dropIndexAt(e))
            }
          }}
          onDragLeave={(e) => {
            if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropAt(null)
          }}
          onDrop={onDrop}
        >
          {upcoming.length === 0 && <div className="q-end faint">{t('Nothing after this track')}</div>}
          {virtualizer.getVirtualItems().map((vi) => (
            <QueueRow
              key={vi.key}
              item={upcoming[vi.index]}
              index={index + 1 + vi.index}
              top={vi.start}
              dragging={draggingUid === upcoming[vi.index].uid}
              onDragStartRow={(e, uid) => {
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData(DND_QUEUE, uid)
                setDraggingUid(uid)
              }}
            />
          ))}
          {dropAt !== null && <div className="drop-line" style={{ top: dropAt * rowH - 1 }} />}
        </div>
      </div>
      <div className="panel-foot">
        <button type="button" className="btn btn-sm btn-ghost" disabled={!upcoming.length} onClick={() => player.clearQueue()}>
          {t('Clear')}
        </button>
        <span className="spacer" />
        <button type="button" className="btn btn-sm" onClick={() => void saveAsPlaylist()}>
          <Icon name="list-add" size={13} /> {t('Save as playlist')}
        </button>
      </div>
    </div>
  )
}

/* ───────────────────────── lyrics ───────────────────────── */

function LyricsPanel(): ReactNode {
  const trackId = usePlayer((s) => (s.index >= 0 ? (s.queue[s.index]?.trackId ?? null) : null))
  const settings = useSettings()
  const [lyrics, setLyrics] = useState<Lyrics | null | undefined>(undefined)
  const [searching, setSearching] = useState(false)
  const [version, setVersion] = useState(0)
  const scrollRef = useRef<HTMLDivElement>(null)
  const userScrollAt = useRef(0)

  useEffect(() => {
    let alive = true
    setLyrics(undefined)
    if (trackId === null) return
    void invoke('library.getLyrics', trackId)
      .then((l) => alive && setLyrics(l))
      .catch(() => alive && setLyrics(null))
    return () => {
      alive = false
    }
  }, [trackId, version])

  // Re-read after the user edits lyrics in a dialog.
  useEffect(() => on('library.changed', () => setVersion((v) => v + 1)), [])

  const lines = useMemo(() => (lyrics?.synced ? parseLrc(lyrics.text) : []), [lyrics])
  const positionMs = usePlayer((s) => s.positionMs)
  const active = lines.length ? activeLine(lines, positionMs + 250) : -1

  useEffect(() => {
    if (active < 0 || Date.now() - userScrollAt.current < 4000) return
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-line="${active}"]`)
    el?.scrollIntoView({ block: 'center', behavior: settings.interface.animations === 'off' ? 'auto' : 'smooth' })
  }, [active, settings.interface.animations])

  const search = async () => {
    if (trackId === null) return
    setSearching(true)
    try {
      const l = await invoke('library.searchLyricsOnline', trackId)
      if (l) setLyrics(l)
      else toast(t('No lyrics found online for this track'))
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setSearching(false)
    }
  }

  if (trackId === null) return <Empty icon="lyrics" title={t('Nothing playing')} />
  if (lyrics === undefined)
    return (
      <div className="empty">
        <span className="spinner" />
      </div>
    )
  if (!lyrics || !lyrics.text.trim()) {
    return (
      <Empty
        icon="lyrics"
        title={t('No lyrics for this track')}
        actions={
          <>
            {settings.privacy.onlineLyrics && (
              <button type="button" className="btn btn-sm" disabled={searching} onClick={() => void search()}>
                {searching ? <span className="spinner" /> : <Icon name="globe" size={13} />} {t('Search online')}
              </button>
            )}
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => openDialog((close) => <LyricsDialog trackId={trackId} onClose={close} />)}>
              {t('Add lyrics…')}
            </button>
          </>
        }
      >
        {settings.privacy.onlineLyrics
          ? t('Lyrics are read from the file’s tags or a .lrc file next to it, or can be looked up on LRCLIB.')
          : t('Lyrics are read from the file’s tags or a .lrc file next to it.')}
      </Empty>
    )
  }

  return (
    <div className="lyrics-panel">
      <div
        ref={scrollRef}
        className={`panel-scroll lyrics ${lines.length ? 'synced' : ''}`}
        onWheel={() => (userScrollAt.current = Date.now())}
        onPointerDown={() => (userScrollAt.current = Date.now())}
      >
        {lines.length ? (
          lines.map((l, i) => (
            <p
              key={i}
              data-line={i}
              className={`ly-line ${i === active ? 'active' : i < active ? 'past' : ''}`}
              onClick={() => player.seek(l.timeMs)}
            >
              {l.text || '♪'}
            </p>
          ))
        ) : (
          <pre className="ly-plain selectable">{lyrics.text}</pre>
        )}
      </div>
      <div className="panel-foot">
        <span className="faint">
          {lyrics.source === 'lrclib' ? t('From LRCLIB') : lyrics.source === 'sidecar' ? t('From .lrc file') : lyrics.source === 'embedded' ? t('From file tags') : t('Added by you')}
        </span>
        <span className="spacer" />
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => openDialog((close) => <LyricsDialog trackId={trackId} onClose={close} />)}>
          <Icon name="edit" size={13} /> {t('Edit')}
        </button>
      </div>
    </div>
  )
}

/* ───────────────────────── info ───────────────────────── */

function Meter({ label, db, range = 12 }: { label: string; db: number; range?: number }): ReactNode {
  const frac = Math.min(1, Math.max(0, -db / range))
  return (
    <div className="gr-meter">
      <span className="gr-label">{label}</span>
      <div className="gr-bar">
        <div style={{ width: `${frac * 100}%` }} />
      </div>
      <span className="gr-val num">{db < -0.05 ? formatDb(db) : '0.0 dB'}</span>
    </div>
  )
}

function InfoPanel(): ReactNode {
  const item = usePlayer((s) => (s.index >= 0 ? s.queue[s.index] : undefined))
  const track = useLibrary((s) => (item ? s.byId.get(item.trackId) : undefined))
  const norm = usePlayer((s) => s.normalization)
  const volume = usePlayer((s) => s.volume)
  const source = usePlayer((s) => s.volumeSource)
  const meter = usePlayer((s) => s.meter)
  const settings = useSettings()
  const playlistName = usePlaylists((s) => (item?.playlistId != null ? s.snapshot.playlists.find((p) => p.id === item.playlistId)?.name : undefined))
  const dyn = effectiveDynamics(settings.audio.preset, settings.audio.custom)
  if (!track) return <Empty icon="info" title={t('Nothing playing')} />
  const L = track.loudness
  return (
    <div className="panel-scroll info-panel selectable">
      <div className="info-head">
        <Artwork id={track.artworkId} size={96} large />
        <div className="col" style={{ gap: 2, minWidth: 0 }}>
          <strong className="ellipsis">{track.title}</strong>
          <span className="ellipsis muted">{track.artist}</span>
          <span className="ellipsis faint">{track.album}</span>
        </div>
      </div>

      <section>
        <h4>{t('Processing')}</h4>
        <dl className="kv">
          <dt>{t('Preset')}</dt>
          <dd>{settings.audio.preset === 'off' ? t('Off') : settings.audio.preset === 'custom' ? t('Custom') : t(settings.audio.preset[0].toUpperCase() + settings.audio.preset.slice(1))}</dd>
          <dt>{t('Gain applied')}</dt>
          <dd className="num">
            {norm && norm.source !== 'off' ? formatDb(norm.gainDb) : t('None')}
            {norm?.source === 'estimate' && <span className="faint"> · {t('estimate')}</span>}
            {norm?.source === 'replaygain' && <span className="faint"> · ReplayGain</span>}
          </dd>
          <dt>{t('Target')}</dt>
          <dd className="num">{dyn.normalize ? `${dyn.targetLufs} LUFS` : '—'}</dd>
          <dt>{t('Ceiling')}</dt>
          <dd className="num">{dyn.limiter.enabled ? `${dyn.limiter.ceilingDbtp.toFixed(1)} dBTP` : '—'}</dd>
          <dt>{t('Volume')}</dt>
          <dd>
            <span className="num">{formatPercent(volume)}</span>{' '}
            <span className="faint">
              {source === 'playlist' ? t('· set in “{name}”', { name: playlistName ?? '' }) : source === 'track' ? t('· track volume') : t('· default')}
            </span>
          </dd>
        </dl>
        <Meter label={t('Compressor')} db={dyn.compressor.enabled ? meter.compressorDb : 0} />
        <Meter label={t('Limiter')} db={dyn.limiter.enabled ? meter.limiterDb : 0} />
      </section>

      <section>
        <h4>{t('Loudness (EBU R128)')}</h4>
        {L ? (
          <dl className="kv">
            <dt>{t('Integrated')}</dt>
            <dd className="num">{L.integrated.toFixed(1)} LUFS</dd>
            <dt>{t('Loudness range')}</dt>
            <dd className="num">{L.range.toFixed(1)} LU</dd>
            <dt>{t('True peak')}</dt>
            <dd className="num">{L.truePeak.toFixed(1)} dBTP</dd>
          </dl>
        ) : (
          <p className="faint">{track.analysisError ? t('Analysis failed: {e}', { e: track.analysisError }) : t('Not analyzed yet.')}</p>
        )}
      </section>

      <section>
        <h4>{t('File')}</h4>
        <dl className="kv">
          <dt>{t('Format')}</dt>
          <dd>
            {codecLabel(track.codec, track.container)}
            {track.lossless ? ` · ${t('lossless')}` : ''}
          </dd>
          {track.sampleRate && (
            <>
              <dt>{t('Sample rate')}</dt>
              <dd className="num">
                {(track.sampleRate / 1000).toFixed(1)} kHz{track.bitDepth ? ` · ${track.bitDepth}-bit` : ''}
              </dd>
            </>
          )}
          {track.bitrate && (
            <>
              <dt>{t('Bitrate')}</dt>
              <dd className="num">{Math.round(track.bitrate / 1000)} kbps</dd>
            </>
          )}
          <dt>{t('Size')}</dt>
          <dd className="num">{formatBytes(track.fileSize)}</dd>
          <dt>{t('Location')}</dt>
          <dd>
            <button type="button" className="link-btn ellipsis" title={track.path} onClick={() => void invoke('library.revealInFolder', track.id)}>
              {track.path}
            </button>
          </dd>
        </dl>
      </section>

      <section>
        <h4>{t('Listening')}</h4>
        <dl className="kv">
          <dt>{t('Plays')}</dt>
          <dd className="num">{track.playCount}</dd>
          <dt>{t('Skips')}</dt>
          <dd className="num">{track.skipCount}</dd>
          <dt>{t('Time listened')}</dt>
          <dd className="num">{formatHours(track.listenedMs)}</dd>
          <dt>{t('Last played')}</dt>
          <dd>{track.lastPlayedAt ? formatRelative(track.lastPlayedAt) : t('Never')}</dd>
          <dt>{t('Added')}</dt>
          <dd>{formatDateTime(track.addedAt)}</dd>
        </dl>
      </section>
    </div>
  )
}

/* ───────────────────────── panel ───────────────────────── */

export function RightPanel(): ReactNode {
  const panel = useUi((s) => s.rightPanel)
  const setPanel = useUi((s) => s.setRightPanel)
  const trackCount = usePlayer((s) => s.queue.length)
  if (!panel) return null
  return (
    <aside className="right-panel" aria-label={t('Side panel')}>
      <div className="panel-head">
        <div className="tabs" role="tablist">
          <button type="button" role="tab" aria-selected={panel === 'queue'} onClick={() => setPanel('queue')}>
            {t('Queue')}
            {trackCount > 0 && <span className="tab-count num">{trackCount}</span>}
          </button>
          <button type="button" role="tab" aria-selected={panel === 'lyrics'} onClick={() => setPanel('lyrics')}>
            {t('Lyrics')}
          </button>
          <button type="button" role="tab" aria-selected={panel === 'info'} onClick={() => setPanel('info')}>
            {t('Info')}
          </button>
        </div>
        <IconButton icon="close" label={t('Close panel')} size="sm" tipPos="left" onClick={() => setPanel(null)} />
      </div>
      {panel === 'queue' && <QueuePanel />}
      {panel === 'lyrics' && <LyricsPanel />}
      {panel === 'info' && <InfoPanel />}
    </aside>
  )
}

