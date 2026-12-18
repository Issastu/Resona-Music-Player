import { useMemo, type ReactNode } from 'react'
import { invoke } from '../lib/api'
import { selectActiveTracks, useLibrary } from '../state/library'
import { errorMessage, navigate, toast } from '../state/ui'
import { t } from '../i18n'
import { Empty } from '../components/ui'
import { Icon } from '../components/Icon'
import { TrackListView } from './common'

export async function addMusicFolder(): Promise<void> {
  const [dir] = await invoke('app.openDialog', { kind: 'folder', title: t('Choose a music folder') })
  if (!dir) return
  try {
    const f = await invoke('library.addFolder', dir)
    if (f) toast(t('Scanning {path}…', { path: dir }))
    else toast(t('That folder is already in your library'))
  } catch (err) {
    toast(errorMessage(err), 'error')
  }
}

export function EmptyLibrary(): ReactNode {
  return (
    <Empty
      icon="songs"
      title={t('Your library is empty')}
      actions={
        <>
          <button type="button" className="btn btn-primary" onClick={() => void addMusicFolder()}>
            <Icon name="folder-plus" size={14} /> {t('Add a music folder')}
          </button>
          <button type="button" className="btn" onClick={() => navigate({ view: 'import' })}>
            <Icon name="import" size={14} /> {t('Import files or links')}
          </button>
        </>
      }
    >
      {t('Add the folder where your music lives and Resona keeps it in sync. You can also drop files anywhere in this window.')}
    </Empty>
  )
}

export function SongsView(): ReactNode {
  const tracks = useLibrary(selectActiveTracks)
  return (
    <TrackListView
      viewKey="songs"
      title={t('Songs')}
      tracks={tracks}
      columns={['index', 'title', 'artist', 'album', 'duration', 'plays', 'favorite']}
      context={{ type: 'library', id: null, label: t('Songs') }}
      defaultSort={{ field: 'artist', dir: 'asc' }}
      empty={<EmptyLibrary />}
    />
  )
}

const DAY = 86400000

export function RecentView(): ReactNode {
  const all = useLibrary(selectActiveTracks)
  const tracks = useMemo(() => {
    const cutoff = Date.now() - 60 * DAY
    const recent = all.filter((x) => x.addedAt >= cutoff)
    // Always show at least the 100 newest, even if the library hasn't changed in a while.
    return recent.length >= 100 ? recent : [...all].sort((a, b) => b.addedAt - a.addedAt).slice(0, 100)
  }, [all])
  return (
    <TrackListView
      viewKey="recent"
      kicker={t('Library')}
      title={t('Recently added')}
      tracks={tracks}
      columns={['index', 'title', 'artist', 'album', 'added', 'duration', 'favorite']}
      context={{ type: 'recent', id: null, label: t('Recently added') }}
      defaultSort={{ field: 'addedAt', dir: 'desc' }}
      empty={<EmptyLibrary />}
    />
  )
}

export function FavoritesView(): ReactNode {
  const all = useLibrary(selectActiveTracks)
  const tracks = useMemo(() => all.filter((x) => x.favorite), [all])
  return (
    <TrackListView
      viewKey="favorites"
      kicker={t('Library')}
      title={t('Favorites')}
      tracks={tracks}
      columns={['index', 'title', 'artist', 'album', 'plays', 'duration', 'favorite']}
      context={{ type: 'favorites', id: null, label: t('Favorites') }}
      defaultSort={{ field: 'artist', dir: 'asc' }}
      empty={
        <Empty icon="heart" title={t('No favorites yet')}>
          {t('Click the heart next to any track, or press Ctrl+L while it plays.')}
        </Empty>
      }
    />
  )
}
