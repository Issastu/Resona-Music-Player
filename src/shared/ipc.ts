/**
 * The complete, typed IPC surface between renderer windows and the main process.
 * Request/response methods go through `ipcRenderer.invoke` on the single channel `resona:invoke`;
 * events are pushed on `resona:event`.
 */
import type {
  AnalysisProgress,
  AppInfo,
  BeginPlayRequest,
  DataUsage,
  DownloadRequest,
  DuplicateGroup,
  ImportJob,
  LibraryChange,
  LibraryFolder,
  LocalImportRequest,
  Lyrics,
  MetadataPatch,
  OpenDialogOptions,
  PlayerCommand,
  PlayerSnapshot,
  PlayHistoryItem,
  PlaylistDetail,
  PlaylistFolder,
  PlaylistStats,
  PlaylistSummary,
  PlaylistsSnapshot,
  SavedSession,
  ScanProgress,
  SmartRules,
  SortSpec,
  StatsDashboard,
  ToolStatus,
  Track,
  UpdatePlayRequest,
  UrlProbe
} from './types'
import type { DeepPartial, Settings } from './settings'

export interface IpcMethods {
  /* settings */
  'settings.get': () => Settings
  'settings.update': (patch: DeepPartial<Settings>) => Settings

  /* library */
  'library.getTracks': () => Track[]
  'library.getFolders': () => LibraryFolder[]
  'library.addFolder': (path: string) => LibraryFolder | null
  'library.removeFolder': (id: number, removeTracks: boolean) => void
  'library.rescan': () => void
  'library.scanStatus': () => ScanProgress
  'library.updateMetadata': (ids: number[], patch: MetadataPatch) => { updated: number; fileErrors: string[] }
  'library.setFavorite': (ids: number[], favorite: boolean) => void
  'library.setArtwork': (ids: number[], imagePath: string | null) => void
  'library.fetchArtworkOnline': (ids: number[]) => { found: number; searched: number }
  'library.deleteTracks': (ids: number[]) => void
  'library.restoreTracks': (ids: number[]) => void
  'library.purgeTracks': (ids: number[], trashFiles: boolean) => { purged: number; trashErrors: string[] }
  'library.findDuplicates': () => DuplicateGroup[]
  'library.checkMissing': () => { missing: number; checked: number }
  'library.relocateTrack': (id: number, newPath: string) => Track | null
  'library.reportDuration': (id: number, durationMs: number) => void
  'library.getLyrics': (id: number) => Lyrics | null
  'library.saveLyrics': (id: number, text: string) => Lyrics | null
  'library.searchLyricsOnline': (id: number) => Lyrics | null
  /** Read a .lrc / .txt lyrics file chosen by the user (text only, ≤ 512 KiB). */
  'library.readLyricsFile': (path: string) => string
  'library.revealInFolder': (id: number) => void
  'library.analyze': (ids: number[], priority: boolean) => void
  'library.reanalyzeAll': () => void
  'library.analysisStatus': () => AnalysisProgress
  'library.getContour': (id: number) => string | null

  /* volume profiles */
  'volumes.getPlaylistProfile': (playlistId: number) => Record<number, number>
  'volumes.setPlaylistTrack': (playlistId: number, trackId: number, volume: number | null) => void
  'volumes.setTrack': (trackIds: number[], volume: number | null) => void
  'volumes.resetPlaylistProfile': (playlistId: number) => void

  /* playlists */
  'playlists.list': () => PlaylistsSnapshot
  'playlists.get': (id: number) => PlaylistDetail | null
  'playlists.create': (input: {
    name: string
    description?: string
    folderId?: number | null
    trackIds?: number[]
    kind?: 'manual' | 'smart'
    rules?: SmartRules | null
  }) => PlaylistSummary
  'playlists.update': (
    id: number,
    patch: { name?: string; description?: string; folderId?: number | null; sort?: SortSpec; rules?: SmartRules }
  ) => PlaylistSummary | null
  'playlists.delete': (id: number) => void
  'playlists.duplicate': (id: number) => PlaylistSummary | null
  'playlists.addTracks': (id: number, trackIds: number[], index?: number) => number
  'playlists.removeEntries': (id: number, entryIds: number[]) => void
  'playlists.moveEntries': (id: number, entryIds: number[], toIndex: number) => void
  'playlists.reorder': (layout: { id: number; folderId: number | null }[]) => void
  'playlists.setArtwork': (id: number, imagePath: string | null) => void
  'playlists.createFolder': (name: string) => PlaylistFolder
  'playlists.renameFolder': (id: number, name: string) => void
  'playlists.deleteFolder': (id: number) => void
  'playlists.setFolderCollapsed': (id: number, collapsed: boolean) => void
  'playlists.reorderFolders': (ids: number[]) => void
  'playlists.export': (id: number, format: 'm3u8' | 'json', trackIds: number[]) => string | null
  'playlists.import': () => { imported: PlaylistSummary[]; missing: number; added: number }

  /* session (queue + position) */
  'state.getSession': () => SavedSession | null
  'state.saveSession': (session: SavedSession) => void
  'state.getUi': () => Record<string, unknown>
  'state.saveUi': (ui: Record<string, unknown>) => void

  /* statistics */
  'stats.beginPlay': (req: BeginPlayRequest) => number | null
  'stats.updatePlay': (req: UpdatePlayRequest) => void
  'stats.dashboard': () => StatsDashboard
  'stats.playlist': (playlistId: number) => PlaylistStats
  'stats.history': (limit: number, beforePlayId: number | null) => PlayHistoryItem[]
  'stats.reset': () => void
  'stats.clearHistoryBefore': (timestamp: number) => number

  /* import / download */
  'import.local': (req: LocalImportRequest) => string
  'import.probeUrl': (url: string) => UrlProbe
  'import.download': (req: DownloadRequest) => string
  'import.cancel': (jobId: string) => void
  'import.jobs': () => ImportJob[]
  'import.clearFinished': () => void
  'import.tools': () => ToolStatus
  'import.installYtDlp': () => ToolStatus
  'import.updateYtDlp': () => { ok: boolean; output: string }

  /* app & system */
  'app.info': () => AppInfo
  'app.openDialog': (opts: OpenDialogOptions) => string[]
  'app.saveDialog': (opts: { title: string; defaultName: string; kind: 'playlist' | 'backup' }) => string | null
  'app.showItemInFolder': (path: string) => void
  'app.openPath': (path: string) => void
  'app.dataUsage': () => DataUsage
  'app.clearArtworkCache': () => void
  'app.backup': () => string | null
  'app.restore': () => { ok: boolean; message: string }
  'app.audioDevicesPermission': () => boolean
  'app.notifyTrack': (info: { title: string; artist: string; album: string; artworkId: string | null }) => void
  'app.setMiniPlayer': (open: boolean) => void
  'app.setMiniAlwaysOnTop': (onTop: boolean) => void
  'app.showMainWindow': () => void
  'app.quit': () => void
  'app.setTitleBarTheme': (theme: { background: string; symbols: string }) => void
  'app.setProgressBar': (progress: number) => void
}

export type IpcMethod = keyof IpcMethods

export interface IpcEvents {
  'library.changed': LibraryChange
  'library.scanProgress': ScanProgress
  'library.analysisProgress': AnalysisProgress
  'library.contourReady': { trackId: number }
  'playlists.changed': PlaylistsSnapshot
  'playlists.contentChanged': { playlistId: number }
  'volumes.changed': { playlistId: number | null; trackIds: number[] }
  'import.job': ImportJob
  'settings.changed': Settings
  'player.command': PlayerCommand
  'player.snapshot': PlayerSnapshot
  'app.openFiles': { paths: string[] }
  'app.windowState': { focused: boolean; visible: boolean; maximized: boolean }
  'stats.changed': { reason: 'play' | 'reset' }
}

export type IpcEvent = keyof IpcEvents

export const INVOKE_CHANNEL = 'resona:invoke'
export const EVENT_CHANNEL = 'resona:event'
export const SEND_CHANNEL = 'resona:send'
export const SYNC_SAVE_CHANNEL = 'resona:save-session-sync'

/** Fire-and-forget messages from renderer windows to main. */
export interface IpcSends {
  'player.snapshot': PlayerSnapshot
  'player.command': PlayerCommand
}

export type InvokeResult<T> = { ok: true; value: T } | { ok: false; error: string }
