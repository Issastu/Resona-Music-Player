import { Component, useEffect, useState, type ErrorInfo, type ReactNode } from 'react'
import { ACCENTS, type Settings } from '@shared/settings'
import { player, usePlayer } from './audio/player'
import { invoke } from './lib/api'
import { setLanguage, t } from './i18n'
import { localizeBuiltIns } from './actions/localize'
import { useLibrary } from './state/library'
import { usePlaylists } from './state/playlists'
import { useImportJobs } from './state/imports'
import { useSettingsStore } from './state/settings'
import { navigate, restoreUi, useUi, type Route } from './state/ui'
import { TitleBar, focusSearch } from './components/TitleBar'
import { Sidebar, createPlaylistFlow } from './components/Sidebar'
import { PlayerBar } from './components/PlayerBar'
import { RightPanel } from './components/RightPanel'
import { ContextMenuHost, DialogHost, ToastHost } from './components/overlays'
import { Icon, ResonaSymbol } from './components/Icon'
import { FavoritesView, RecentView, SongsView } from './views/Songs'
import { AlbumView, AlbumsView, ArtistView, ArtistsView, GenreView, GenresView } from './views/Albums'
import { PlaylistView } from './views/Playlist'
import { DeletedView, DuplicatesView, HistoryView, MissingView, SearchView } from './views/Maintenance'
import { NowPlayingView } from './views/NowPlaying'
import { ImportView, importLocal } from './views/Import'
import { StatsView } from './views/Stats'
import { SettingsView } from './views/Settings'

/* ───────── theme ───────── */

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)')

function effectiveTheme(s: Settings): 'dark' | 'light' {
  return s.interface.theme === 'system' ? (darkQuery.matches ? 'dark' : 'light') : s.interface.theme
}

function useAppearance(settings: Settings | null): void {
  const [systemDark, setSystemDark] = useState(darkQuery.matches)
  useEffect(() => {
    const fn = () => setSystemDark(darkQuery.matches)
    darkQuery.addEventListener('change', fn)
    return () => darkQuery.removeEventListener('change', fn)
  }, [])
  useEffect(() => {
    if (!settings) return
    const theme = effectiveTheme(settings)
    const root = document.documentElement
    root.dataset.theme = theme
    root.dataset.compact = String(settings.interface.compact)
    root.dataset.animations = settings.interface.animations
    root.style.setProperty('--accent', ACCENTS[settings.interface.accent][theme])
    const css = getComputedStyle(root)
    void invoke('app.setTitleBarTheme', {
      background: css.getPropertyValue('--bg').trim() || (theme === 'dark' ? '#0D0E10' : '#F4F3F0'),
      symbols: css.getPropertyValue('--text-2').trim() || (theme === 'dark' ? '#A9ABB0' : '#52555C')
    }).catch(() => undefined)
  }, [settings, systemDark])
}

/* ───────── keyboard ───────── */

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true
  if (target instanceof HTMLInputElement) return !['checkbox', 'radio', 'button', 'range'].includes(target.type)
  return false
}

function onKeyDown(e: KeyboardEvent): void {
  const ctrl = e.ctrlKey || e.metaKey
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
  const ui = useUi.getState()

  // These work even while typing.
  if (ctrl && !e.shiftKey && key === 'f') {
    e.preventDefault()
    focusSearch()
    return
  }
  if (ctrl && key === ',') {
    e.preventDefault()
    navigate({ view: 'settings' })
    return
  }
  if (isTyping(e.target)) return
  const onRange = e.target instanceof HTMLInputElement && e.target.type === 'range'
  // Leave keys alone while a dialog or menu is open (they handle their own keyboard).
  if (ui.dialogs.length || ui.menu) return

  const run = (fn: () => void) => {
    e.preventDefault()
    fn()
  }
  if (e.altKey && !ctrl) {
    if (key === 'ArrowLeft') return run(() => ui.goBack())
    if (key === 'ArrowRight') return run(() => ui.goForward())
    return
  }
  if (ctrl && e.shiftKey) {
    if (key === 'm') return run(() => void invoke('app.setMiniPlayer', true))
    if (key === 'l') return run(() => ui.toggleRightPanel('lyrics'))
    return
  }
  if (ctrl) {
    switch (key) {
      case 'ArrowRight':
        return run(() => void player.next())
      case 'ArrowLeft':
        return run(() => void player.previous())
      case 'ArrowUp':
        return run(() => player.adjustVolume(0.05))
      case 'ArrowDown':
        return run(() => player.adjustVolume(-0.05))
      case 's':
        return run(() => player.toggleShuffle())
      case 'r':
        return run(() => player.cycleRepeat())
      case 'l':
        return run(() => void player.toggleFavoriteCurrent())
      case 'q':
        return run(() => ui.toggleRightPanel('queue'))
      case 'i':
        return run(() => ui.toggleRightPanel('info'))
      case 'n':
        return run(() => void createPlaylistFlow())
    }
    return
  }
  if (e.shiftKey && !onRange) {
    if (key === 'ArrowRight') return run(() => player.seekBy(10_000))
    if (key === 'ArrowLeft') return run(() => player.seekBy(-10_000))
  }
  if (e.shiftKey) return
  if (key === ' ' && !onRange) return run(() => void player.toggle())
  if (key === 'm') return run(() => player.toggleMute())
}

/* ───────── file drop ───────── */

function useFileDrop(): boolean {
  const [over, setOver] = useState(false)
  useEffect(() => {
    let depth = 0
    const hasFiles = (e: DragEvent) => Boolean(e.dataTransfer?.types.includes('Files'))
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth++
      setOver(true)
    }
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setOver(false)
    }
    const overFn = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    }
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setOver(false)
      // A drop on a playlist in the sidebar adds the imported files there.
      const target = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-playlist-drop]')
      const playlistId = target ? Number(target.dataset.playlistDrop) || null : null
      const paths = [...(e.dataTransfer?.files ?? [])].map((f) => window.resona.pathForFile(f)).filter(Boolean)
      if (paths.length) void importLocal(paths, playlistId)
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragleave', leave)
    window.addEventListener('dragover', overFn)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('dragover', overFn)
      window.removeEventListener('drop', drop)
    }
  }, [])
  return over
}

/* ───────── router ───────── */

/** Keeps a failing view from taking the whole window down; the rest of the app stays usable. */
class ViewBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('View crashed:', error, info.componentStack)
  }
  render(): ReactNode {
    if (!this.state.error) return this.props.children
    return (
      <div className="view">
        <div className="empty">
          <Icon name="alert" size={22} />
          <h3>{t('This page couldn’t be shown')}</h3>
          <p className="mono selectable" style={{ maxWidth: 560 }}>
            {this.state.error.message}
          </p>
          <div className="empty-actions">
            <button type="button" className="btn" onClick={() => this.setState({ error: null })}>
              {t('Try again')}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => navigate({ view: 'songs' })}>
              {t('Go to Songs')}
            </button>
          </div>
        </div>
      </div>
    )
  }
}

function routeKey(r: Route): string {
  return JSON.stringify(r.view === 'search' ? { view: 'search' } : r)
}

function RouteView({ route }: { route: Route }): ReactNode {
  switch (route.view) {
    case 'songs':
      return <SongsView />
    case 'albums':
      return <AlbumsView />
    case 'album':
      return <AlbumView albumKey={route.key} />
    case 'artists':
      return <ArtistsView />
    case 'artist':
      return <ArtistView artistKey={route.key} />
    case 'genres':
      return <GenresView />
    case 'genre':
      return <GenreView genreKey={route.key} />
    case 'recent':
      return <RecentView />
    case 'favorites':
      return <FavoritesView />
    case 'history':
      return <HistoryView />
    case 'playlist':
      return <PlaylistView id={route.id} />
    case 'import':
      return <ImportView />
    case 'stats':
      return <StatsView />
    case 'settings':
      return <SettingsView section={route.section} />
    case 'search':
      return <SearchView q={route.q} />
    case 'duplicates':
      return <DuplicatesView />
    case 'missing':
      return <MissingView />
    case 'deleted':
      return <DeletedView />
    case 'nowplaying':
      return <NowPlayingView />
  }
}

function Shell(): ReactNode {
  const route = useUi((s) => s.route)
  const rightPanel = useUi((s) => s.rightPanel)
  const dropping = useFileDrop()
  const immersive = route.view === 'nowplaying'

  useEffect(() => {
    window.addEventListener('keydown', onKeyDown)
    const mouse = (e: MouseEvent) => {
      if (e.button === 3) useUi.getState().goBack()
      else if (e.button === 4) useUi.getState().goForward()
    }
    window.addEventListener('mouseup', mouse)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('mouseup', mouse)
    }
  }, [])

  return (
    <div className={`app ${rightPanel && !immersive ? 'with-panel' : ''} ${immersive ? 'immersive' : ''}`}>
      <TitleBar />
      <Sidebar />
      <main className="main" key={routeKey(route)}>
        <ViewBoundary>
          <RouteView route={route} />
        </ViewBoundary>
      </main>
      {rightPanel && !immersive && <RightPanel />}
      <PlayerBar />
      <ContextMenuHost />
      <DialogHost />
      <ToastHost />
      {dropping && (
        <div className="drop-overlay">
          <div className="drop-card">
            <Icon name="import" size={22} />
            <strong>{t('Drop to import')}</strong>
            <span className="muted">{t('Audio and video files or whole folders')}</span>
          </div>
        </div>
      )}
    </div>
  )
}

/* ───────── bootstrap ───────── */

function Splash({ error }: { error?: string }): ReactNode {
  return (
    <div className="splash drag-region">
      <ResonaSymbol size={44} />
      {error ? (
        <div className="splash-error selectable no-drag">
          <strong>Resona couldn’t start</strong>
          <span className="mono">{error}</span>
          <button type="button" className="btn" onClick={() => location.reload()}>
            Try again
          </button>
        </div>
      ) : null}
    </div>
  )
}

export function App(): ReactNode {
  const settings = useSettingsStore((s) => s.settings)
  const ready = usePlayer((s) => s.ready)
  const [error, setError] = useState<string | null>(null)
  useAppearance(settings)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const s = await useSettingsStore.getState().load()
        setLanguage(s.general.language)
        await Promise.all([useLibrary.getState().load(), usePlaylists.getState().load(), useImportJobs.getState().load(), restoreUi(s.general.startupView)])
        if (cancelled) return
        await player.init()
      } catch (err) {
        console.error(err)
        setError(err instanceof Error ? err.message : String(err))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const language = settings?.general.language ?? 'en'
  // Set synchronously so the re-mounted tree renders in the new language straight away.
  if (settings) setLanguage(language)
  const playlistsLoaded = usePlaylists((s) => s.loaded)
  useEffect(() => {
    if (playlistsLoaded) void localizeBuiltIns()
  }, [language, playlistsLoaded])

  if (error) return <Splash error={error} />
  if (!settings || !ready) return <Splash />
  // Re-mount on language change so every string re-renders in the new language.
  return <Shell key={language} />
}
