import { useMemo, useState, type ReactNode } from 'react'
import { formatPercent, resolveVolume } from '@shared/audio'
import { Dialog } from '../components/overlays'
import { Range, Segmented } from '../components/ui'
import { invoke } from '../lib/api'
import { getTrack } from '../state/library'
import { usePlaylists } from '../state/playlists'
import { useSettings } from '../state/settings'
import { errorMessage, toast } from '../state/ui'
import { t } from '../i18n'

/**
 * Set the volume of one or more tracks, either for a single playlist (its volume profile) or as the tracks'
 * own volume, which applies everywhere a playlist has no setting of its own.
 */
export function VolumeDialog({ trackIds, playlistId, onClose }: { trackIds: number[]; playlistId: number | null; onClose: () => void }): ReactNode {
  const settings = useSettings()
  const profile = usePlaylists((s) => (playlistId != null ? s.profiles.get(playlistId) : undefined))
  const playlist = usePlaylists((s) => (playlistId != null ? s.snapshot.playlists.find((p) => p.id === playlistId) : undefined))
  const [scope, setScope] = useState<'playlist' | 'track'>(playlistId != null ? 'playlist' : 'track')
  const first = getTrack(trackIds[0])
  const initial = useMemo(() => {
    if (!first) return settings.playback.defaultVolume
    return resolveVolume({
      playlistVolume: scope === 'playlist' && profile ? profile[first.id] : null,
      trackVolume: first.volume,
      defaultVolume: settings.playback.defaultVolume
    }).volume
  }, [first, profile, scope, settings.playback.defaultVolume])
  const [value, setValue] = useState<number | null>(null)
  const v = value ?? initial

  const apply = async (vol: number | null) => {
    try {
      if (scope === 'playlist' && playlistId != null) {
        for (const id of trackIds) await invoke('volumes.setPlaylistTrack', playlistId, id, vol)
      } else {
        await invoke('volumes.setTrack', trackIds, vol)
      }
      toast(vol === null ? t('Volume reset') : t('Volume set to {v}', { v: formatPercent(vol) }), 'success')
      onClose()
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const title = trackIds.length === 1 && first ? first.title : t('{n} tracks', { n: trackIds.length })
  return (
    <Dialog
      title={t('Volume — {title}', { title })}
      icon="volume-2"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={() => void apply(null)}>
            {scope === 'playlist' ? t('Use the track’s volume') : t('Use the default volume')}
          </button>
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void apply(v)}>
            {t('Save')}
          </button>
        </>
      }
    >
      {playlistId != null && (
        <div className="field">
          <span className="field-label">{t('Applies to')}</span>
          <Segmented
            value={scope}
            onChange={(s) => {
              setScope(s)
              setValue(null)
            }}
            options={[
              { value: 'playlist', label: t('Only in “{name}”', { name: playlist?.name ?? '' }) },
              { value: 'track', label: t('Everywhere else') }
            ]}
          />
        </div>
      )}
      <div className="row" style={{ gap: 14 }}>
        <Range value={v} min={0} max={1} step={0.01} onChange={setValue} label={t('Volume')} alwaysThumb />
        <span className="num" style={{ width: 44, textAlign: 'right', fontWeight: 600 }}>
          {formatPercent(v)}
        </span>
      </div>
      <p className="field-hint" style={{ lineHeight: 1.55 }}>
        {t(
          'Resona uses the first setting that exists: the playlist’s own volume for this track, then the track’s volume, then the default volume ({d}). Settings in one playlist never change another.',
          { d: formatPercent(settings.playback.defaultVolume) }
        )}
      </p>
    </Dialog>
  )
}
