import { type ReactNode } from 'react'
import { player, usePlayer } from '../audio/player'
import { albumKeyOf, artistKeyOf, useLibrary } from '../state/library'
import { useSettings, updateSettings } from '../state/settings'
import { navigate, useUi } from '../state/ui'
import { t } from '../i18n'
import { Artwork, Empty, Segmented } from '../components/ui'
import { Icon } from '../components/Icon'
import { VideoSurface, Visualizer } from '../components/Media'
import { codecLabel } from '../lib/format'

export function NowPlayingView(): ReactNode {
  const item = usePlayer((s) => (s.index >= 0 ? s.queue[s.index] : undefined))
  const track = useLibrary((s) => (item ? s.byId.get(item.trackId) : undefined))
  const videoVisible = usePlayer((s) => s.videoVisible)
  const context = usePlayer((s) => s.context)
  const settings = useSettings()
  const goBack = useUi((s) => s.goBack)
  if (!track) {
    return (
      <div className="view">
        <Empty icon="waveform" title={t('Nothing playing')}>
          {t('Pick something from your library to start listening.')}
        </Empty>
      </div>
    )
  }
  const showVideo = track.isVideo && videoVisible
  return (
    <div className={`view nowplaying ${showVideo ? 'is-video' : ''}`}>
      <div className="np-top">
        <button type="button" className="btn btn-ghost btn-sm" onClick={goBack}>
          <Icon name="chevron-down" size={14} /> {t('Close')}
        </button>
        <span className="spacer" />
        {track.isVideo && (
          <Segmented
            value={videoVisible ? 'video' : 'audio'}
            onChange={(v) => player.setVideoVisible(v === 'video')}
            options={[
              { value: 'video', label: t('Video') },
              { value: 'audio', label: t('Audio only') }
            ]}
          />
        )}
        {!showVideo && (
          <button
            type="button"
            className={`btn btn-ghost btn-sm ${settings.interface.visualizer ? 'accent' : ''}`}
            onClick={() => void updateSettings({ interface: { visualizer: !settings.interface.visualizer } })}
          >
            <Icon name="visualizer" size={14} /> {t('Visualizer')}
          </button>
        )}
      </div>
      <div className="np-stage">
        {showVideo ? (
          <VideoSurface trackId={track.id} />
        ) : (
          <div className={`np-art ${settings.interface.nowPlayingArtwork}`}>
            <Artwork id={track.artworkId} size={380} large />
          </div>
        )}
      </div>
      <div className="np-meta">
        <h1 className="np-title">{track.title}</h1>
        <div className="np-sub">
          <button type="button" className="link-btn" onClick={() => track.artist && navigate({ view: 'artist', key: artistKeyOf(track.artist) })}>
            {track.artist || t('Unknown artist')}
          </button>
          {track.album && (
            <>
              <span className="faint"> · </span>
              <button type="button" className="link-btn" onClick={() => navigate({ view: 'album', key: albumKeyOf(track) })}>
                {track.album}
              </button>
            </>
          )}
        </div>
        <div className="np-facts faint">
          {codecLabel(track.codec, track.container)}
          {track.sampleRate ? ` · ${(track.sampleRate / 1000).toFixed(1)} kHz` : ''}
          {track.lossless && track.bitDepth ? ` · ${track.bitDepth}-bit` : ''}
          {context ? ` · ${t('Playing from {label}', { label: context.label })}` : ''}
        </div>
      </div>
      {!showVideo && settings.interface.visualizer && <Visualizer className="np-vis" bars={72} />}
    </div>
  )
}
