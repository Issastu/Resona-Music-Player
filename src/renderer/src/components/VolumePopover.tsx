/** Anchored volume editor for one track, in a playlist's profile or as the track's own volume. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { formatPercent, resolveVolume } from '@shared/audio'
import { currentItem, player } from '../audio/player'
import { invoke } from '../lib/api'
import { getTrack } from '../state/library'
import { usePlaylists } from '../state/playlists'
import { useSettings } from '../state/settings'
import { errorMessage, toast } from '../state/ui'
import { t } from '../i18n'
import { Range } from './ui'

export function VolumePopover({
  anchor,
  trackId,
  playlistId,
  onClose
}: {
  anchor: DOMRect
  trackId: number
  playlistId: number | null
  onClose: () => void
}): ReactNode {
  const settings = useSettings()
  const ref = useRef<HTMLDivElement>(null)
  const profile = usePlaylists((s) => (playlistId != null ? s.profiles.get(playlistId) : undefined))
  const track = getTrack(trackId)
  const resolved = resolveVolume({
    playlistVolume: playlistId != null && profile ? profile[trackId] : null,
    trackVolume: track?.volume,
    defaultVolume: settings.playback.defaultVolume
  })
  const [value, setValue] = useState(resolved.volume)
  const [pos, setPos] = useState({ left: anchor.right - 240, top: anchor.bottom + 6 })

  // Live: if this exact track is playing in this same scope, drive the player directly.
  const live = () => {
    const item = currentItem()
    return item && item.trackId === trackId && (item.playlistId ?? null) === playlistId
  }

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    let top = anchor.bottom + 6
    if (top + r.height > window.innerHeight - 8) top = anchor.top - r.height - 6
    setPos({ left: Math.max(8, Math.min(window.innerWidth - r.width - 8, anchor.right - r.width)), top })
  }, [anchor])

  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key)
    }
  }, [onClose])

  const persist = async (v: number | null) => {
    try {
      if (playlistId != null) await invoke('volumes.setPlaylistTrack', playlistId, trackId, v)
      else await invoke('volumes.setTrack', [trackId], v)
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const sourceLabel =
    resolved.source === 'playlist'
      ? t('Set for this playlist')
      : resolved.source === 'track'
        ? playlistId != null
          ? t('Inherited from the track’s volume')
          : t('Track volume')
        : t('Default volume')

  return createPortal(
    <div ref={ref} className="popover vol-pop" style={{ left: pos.left, top: pos.top }} role="dialog" aria-label={t('Volume')}>
      <div className="vol-pop-head">
        <span className="ellipsis" style={{ fontWeight: 600 }}>
          {track?.title}
        </span>
        <span className="num" style={{ fontWeight: 600 }}>
          {formatPercent(value)}
        </span>
      </div>
      <Range
        value={value}
        onChange={(v) => {
          setValue(v)
          if (live()) player.setVolume(v)
        }}
        onCommit={(v) => {
          if (!live()) void persist(v)
        }}
        label={t('Volume')}
        alwaysThumb
      />
      <div className="vol-pop-foot">
        <span className="faint">{sourceLabel}</span>
        {(playlistId != null ? resolved.source === 'playlist' : resolved.source === 'track') && (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => {
              void persist(null)
              onClose()
            }}
          >
            {t('Reset')}
          </button>
        )}
      </div>
    </div>,
    document.body
  )
}
