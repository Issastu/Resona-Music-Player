import { useState, type ReactNode } from 'react'
import type { PlaylistSummary } from '@shared/types'
import { Dialog } from '../components/overlays'
import { Icon } from '../components/Icon'
import { Artwork, Select } from '../components/ui'
import { invoke } from '../lib/api'
import { playlistArtUrl } from '../lib/art'
import { usePlaylists } from '../state/playlists'
import { errorMessage, toast } from '../state/ui'
import { t } from '../i18n'

export function PlaylistDialog({ playlist, onClose }: { playlist: PlaylistSummary; onClose: () => void }): ReactNode {
  const live = usePlaylists((s) => s.snapshot.playlists.find((p) => p.id === playlist.id)) ?? playlist
  const folders = usePlaylists((s) => s.snapshot.folders)
  const [name, setName] = useState(playlist.name)
  const [description, setDescription] = useState(playlist.description)
  const [folderId, setFolderId] = useState<number | null>(playlist.folderId)

  const save = async () => {
    if (!name.trim()) return
    try {
      await invoke('playlists.update', playlist.id, { name: name.trim(), description: description.trim(), folderId })
      onClose()
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const chooseArt = async () => {
    const [file] = await invoke('app.openDialog', { kind: 'image' })
    if (!file) return
    try {
      await invoke('playlists.setArtwork', playlist.id, file)
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  return (
    <Dialog
      title={t('Playlist details')}
      size="wide"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={!name.trim()} onClick={() => void save()}>
            {t('Save')}
          </button>
        </>
      }
    >
      <div className="meta-dialog">
        <div className="meta-art">
          <Artwork id={null} size={168} icon="playlist" src={live.hasArtwork ? playlistArtUrl(live.id, live.artworkVersion) : null} />
          <div className="col" style={{ gap: 4 }}>
            <button type="button" className="btn btn-sm" onClick={() => void chooseArt()}>
              <Icon name="image" size={14} /> {t('Choose image…')}
            </button>
            {live.hasArtwork && (
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => void invoke('playlists.setArtwork', playlist.id, null)}>
                {t('Remove image')}
              </button>
            )}
          </div>
        </div>
        <form
          className="meta-fields"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <div className="field">
            <label htmlFor="pl-name">{t('Name')}</label>
            <input id="pl-name" className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="pl-desc">{t('Description')}</label>
            <textarea id="pl-desc" className="textarea" rows={4} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="field">
            <label>{t('Folder')}</label>
            <Select<number>
              value={folderId ?? -1}
              onChange={(v) => setFolderId(v === -1 ? null : v)}
              options={[{ value: -1, label: t('No folder') }, ...folders.map((f) => ({ value: f.id, label: f.name }))]}
            />
          </div>
          <button type="submit" hidden />
        </form>
      </div>
    </Dialog>
  )
}
