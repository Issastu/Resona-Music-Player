import type { ReactNode } from 'react'
import { effectiveDynamics, formatPercent } from '@shared/audio'
import { player, usePlayer } from '../audio/player'
import { invoke } from '../lib/api'
import { formatDb } from '../lib/format'
import { artistKeyOf, useLibrary } from '../state/library'
import { usePlaylists } from '../state/playlists'
import { useSettings } from '../state/settings'
import { navigate, useUi, type MenuItem } from '../state/ui'
import { t } from '../i18n'
import { Icon, type IconName } from './Icon'
import { showMenuBelow, openDialog } from './overlays'
import { SeekBar } from './SeekBar'
import { Artwork, IconButton, Range } from './ui'
import { SleepTimerDialog } from '../dialogs/SleepTimerDialog'

function useCurrent() {
  const trackId = usePlayer((s) => (s.index >= 0 ? (s.queue[s.index]?.trackId ?? null) : null))
  const playlistId = usePlayer((s) => (s.index >= 0 ? (s.queue[s.index]?.playlistId ?? null) : null))
  const track = useLibrary((s) => (trackId !== null ? s.byId.get(trackId) : undefined))
  return { trackId, playlistId, track }
}

function VolumeControl(): ReactNode {
  const volume = usePlayer((s) => s.volume)
  const source = usePlayer((s) => s.volumeSource)
  const muted = usePlayer((s) => s.muted)
  const { track, playlistId } = useCurrent()
  const playlistName = usePlaylists((s) => (playlistId != null ? s.snapshot.playlists.find((p) => p.id === playlistId)?.name : undefined))
  const settings = useSettings()
  const icon: IconName = muted || volume === 0 ? 'mute' : volume < 0.34 ? 'volume-0' : volume < 0.67 ? 'volume-1' : 'volume-2'
  const scopeLabel = source === 'playlist' ? t('Playlist') : source === 'track' ? t('Track') : t('Default')

  const scopeMenu = (el: HTMLElement) => {
    if (!track) return
    const items: MenuItem[] = []
    if (playlistId != null) {
      items.push({
        label:
          source === 'playlist'
            ? t('Saved for this track in “{name}” only', { name: playlistName ?? '' })
            : t('Changes are saved for this track in “{name}” only', { name: playlistName ?? '' }),
        disabled: true
      })
      items.push({ separator: true })
      if (source === 'playlist') {
        items.push({ label: t('Use the track’s own volume here'), icon: 'undo', onSelect: () => void player.resetVolume('playlist') })
      }
      items.push({
        label: t('Save {v} as the track’s volume everywhere', { v: formatPercent(volume) }),
        icon: 'check',
        onSelect: () => void invoke('volumes.setTrack', [track.id], volume)
      })
    } else {
      items.push({
        label: source === 'track' ? t('Saved as this track’s volume') : t('Using the default volume ({v})', { v: formatPercent(settings.playback.defaultVolume) }),
        disabled: true
      })
      if (source === 'track') {
        items.push({ separator: true })
        items.push({ label: t('Reset to the default volume'), icon: 'undo', onSelect: () => void player.resetVolume('track') })
      }
    }
    showMenuBelow(el, items, 'right')
  }

  return (
    <div className="volume">
      <IconButton icon={icon} label={muted ? t('Unmute') : t('Mute')} onClick={() => player.toggleMute()} />
      <Range
        value={muted ? 0 : volume}
        onChange={(v) => {
          if (muted) player.toggleMute()
          player.setVolume(v)
        }}
        disabled={!track}
        label={t('Volume')}
        style={{ width: 92 }}
      />
      <button
        type="button"
        className={`vol-scope ${source}`}
        disabled={!track}
        onClick={(e) => scopeMenu(e.currentTarget)}
        data-tip={t('Where this volume is saved')}
      >
        <span className="num">{formatPercent(volume)}</span>
        <span className="vol-scope-label">{scopeLabel}</span>
      </button>
    </div>
  )
}

function NormalizationChip(): ReactNode {
  const norm = usePlayer((s) => s.normalization)
  const settings = useSettings()
  const meter = usePlayer((s) => s.meter)
  if (!norm) return null
  const off = norm.source === 'off'
  const active = meter.limiterDb < -0.3 || meter.compressorDb < -0.3
  const target = effectiveDynamics(settings.audio.preset, settings.audio.custom).targetLufs
  const tip = off
    ? t('Normalization is off')
    : norm.source === 'analysis'
      ? t('Measured {m} LUFS, target {t} LUFS', { m: norm.measuredLufs?.toFixed(1) ?? '?', t: target })
      : norm.source === 'replaygain'
        ? t('Using ReplayGain tags until analysis finishes')
        : t('Not analyzed yet — a safe estimate is used')
  return (
    <button
      type="button"
      className={`norm-chip ${off ? 'off' : ''} ${active ? 'active' : ''}`}
      onClick={() => navigate({ view: 'settings', section: 'audio' })}
      data-tip={tip}
    >
      <Icon name="loudness" size={14} />
      <span className="num">{off ? t('Off') : formatDb(norm.gainDb)}</span>
    </button>
  )
}

export function PlayerBar(): ReactNode {
  const playing = usePlayer((s) => s.playing)
  const buffering = usePlayer((s) => s.buffering)
  const shuffle = usePlayer((s) => s.shuffle)
  const repeat = usePlayer((s) => s.repeat)
  const hasQueue = usePlayer((s) => s.queue.length > 0)
  const sleep = usePlayer((s) => s.sleep)
  const error = usePlayer((s) => s.error)
  const rightPanel = useUi((s) => s.rightPanel)
  const toggleRight = useUi((s) => s.toggleRightPanel)
  const durationMs = usePlayer((s) => s.durationMs)
  const { track } = useCurrent()

  return (
    <footer className="player" aria-label={t('Player')}>
      <div className="player-left">
        {track ? (
          <>
            <button type="button" className="player-art" onClick={() => navigate({ view: 'nowplaying' })} aria-label={t('Now playing')}>
              <Artwork id={track.artworkId} size={52} />
              <span className="player-art-expand">
                <Icon name="expand" size={14} />
              </span>
            </button>
            <div className="player-meta">
              <button type="button" className="player-title ellipsis" onClick={() => navigate({ view: 'nowplaying' })} title={track.title}>
                {track.title}
              </button>
              <button
                type="button"
                className="player-artist ellipsis"
                onClick={() => track.artist && navigate({ view: 'artist', key: artistKeyOf(track.artist) })}
                title={track.artist}
              >
                {track.artist || t('Unknown artist')}
              </button>
              {error && (
                <span className="player-error ellipsis" title={error}>
                  <Icon name="alert" size={12} /> {error}
                </span>
              )}
            </div>
            <IconButton
              icon={track.favorite ? 'heart-filled' : 'heart'}
              label={track.favorite ? t('Remove from favorites') : t('Add to favorites')}
              active={track.favorite}
              className="fav-btn"
              onClick={() => void invoke('library.setFavorite', [track.id], !track.favorite)}
            />
          </>
        ) : (
          <div className="player-meta faint">{t('Nothing playing')}</div>
        )}
      </div>

      <div className="player-center">
        <div className="transport">
          <IconButton icon="shuffle" label={shuffle ? t('Shuffle on') : t('Shuffle off')} active={shuffle} onClick={() => player.toggleShuffle()} />
          <IconButton icon="previous" label={t('Previous')} disabled={!hasQueue} onClick={() => void player.previous()} />
          <button
            type="button"
            className={`play-btn ${buffering ? 'buffering' : ''}`}
            aria-label={playing ? t('Pause') : t('Play')}
            onClick={() => void player.toggle()}
          >
            <Icon name={playing ? 'pause' : 'play'} size={18} />
          </button>
          <IconButton icon="next" label={t('Next')} disabled={!hasQueue} onClick={() => void player.next()} />
          <IconButton
            icon={repeat === 'one' ? 'repeat-one' : 'repeat'}
            label={repeat === 'off' ? t('Repeat off') : repeat === 'all' ? t('Repeat all') : t('Repeat one')}
            active={repeat !== 'off'}
            onClick={() => player.cycleRepeat()}
          />
        </div>
        <SeekBar trackId={track?.id ?? null} hasContour={Boolean(track?.hasContour)} durationMs={durationMs || track?.durationMs || 0} />
      </div>

      <div className="player-right">
        <NormalizationChip />
        <IconButton
          icon="moon"
          label={sleep.mode === 'off' ? t('Sleep timer') : t('Sleep timer is on')}
          active={sleep.mode !== 'off'}
          onClick={() => openDialog((close) => <SleepTimerDialog onClose={close} />)}
        />
        <IconButton icon="lyrics" label={t('Lyrics')} active={rightPanel === 'lyrics'} onClick={() => toggleRight('lyrics')} />
        <IconButton icon="queue" label={t('Queue')} active={rightPanel === 'queue'} onClick={() => toggleRight('queue')} />
        <VolumeControl />
        <IconButton icon="mini-player" label={t('Mini player')} tipPos="left" onClick={() => void invoke('app.setMiniPlayer', true)} />
      </div>
    </footer>
  )
}
