/**
 * Domain types shared by the main process, preload and renderer.
 * Everything here must be structured-clone friendly (plain data only).
 */

export interface Loudness {
  /** Integrated loudness (EBU R128 / ITU-R BS.1770), LUFS. */
  integrated: number
  /** Maximum true peak, dBTP. */
  truePeak: number
  /** Loudness range, LU. */
  range: number
}

export interface ReplayGainTag {
  /** Track gain in dB relative to the ReplayGain reference (-18 LUFS for RG2). */
  gainDb: number
  /** Linear sample peak (1.0 = 0 dBFS), if tagged. */
  peak: number | null
}

export interface Track {
  id: number
  path: string
  title: string
  artist: string
  album: string
  albumArtist: string
  genre: string
  year: number | null
  trackNo: number | null
  discNo: number | null
  durationMs: number
  codec: string | null
  container: string | null
  sampleRate: number | null
  bitDepth: number | null
  bitrate: number | null
  channels: number | null
  lossless: boolean
  isVideo: boolean
  artworkId: string | null
  fileSize: number
  addedAt: number
  favorite: boolean
  /** Global per-track volume (0..1). null = never configured → falls back to the default volume. */
  volume: number | null
  playCount: number
  skipCount: number
  lastPlayedAt: number | null
  listenedMs: number
  missing: boolean
  deletedAt: number | null
  loudness: Loudness | null
  replayGain: ReplayGainTag | null
  analysisError: string | null
  hasContour: boolean
  sourceUrl: string | null
  metaEdited: boolean
}

export interface LibraryFolder {
  id: number
  path: string
  addedAt: number
  trackCount: number
}

export interface MetadataPatch {
  title?: string
  artist?: string
  album?: string
  albumArtist?: string
  genre?: string
  year?: number | null
  trackNo?: number | null
  discNo?: number | null
}

export interface LibraryChange {
  upserted: Track[]
  removed: number[]
  /** True when the renderer should drop its cache and refetch everything. */
  reset?: boolean
}

export interface ScanProgress {
  active: boolean
  phase: 'idle' | 'discovering' | 'reading' | 'checking' | 'done'
  done: number
  total: number
  added: number
  updated: number
  removed: number
  current: string | null
}

export interface AnalysisProgress {
  active: boolean
  pending: number
  done: number
  failed: number
  currentTrackId: number | null
  available: boolean
}

export interface DuplicateGroup {
  key: string
  reason: 'identical-file' | 'same-song'
  trackIds: number[]
}

export interface Lyrics {
  trackId: number
  text: string
  synced: boolean
  source: 'embedded' | 'sidecar' | 'user' | 'lrclib'
}

/* ───────────────────────────── Playlists ───────────────────────────── */

export type SortField =
  | 'manual'
  | 'title'
  | 'artist'
  | 'album'
  | 'genre'
  | 'year'
  | 'duration'
  | 'addedAt'
  | 'playCount'
  | 'lastPlayedAt'
  | 'listenedMs'
  | 'random'

export interface SortSpec {
  field: SortField
  dir: 'asc' | 'desc'
}

export type SmartField =
  | 'title'
  | 'artist'
  | 'album'
  | 'albumArtist'
  | 'genre'
  | 'year'
  | 'durationSec'
  | 'playCount'
  | 'listenedMin'
  | 'addedDaysAgo'
  | 'lastPlayedDaysAgo'
  | 'neverPlayed'
  | 'favorite'
  | 'lossless'
  | 'isVideo'
  | 'codec'

export type SmartOperator =
  | 'contains'
  | 'notContains'
  | 'is'
  | 'isNot'
  | 'startsWith'
  | 'gt'
  | 'lt'
  | 'between'
  | 'isTrue'
  | 'isFalse'

export interface SmartRule {
  field: SmartField
  op: SmartOperator
  value?: string | number
  value2?: number
}

export interface SmartRules {
  match: 'all' | 'any'
  rules: SmartRule[]
  limit: number | null
  sort: SortSpec
}

export interface PlaylistFolder {
  id: number
  name: string
  position: number
  collapsed: boolean
}

export interface PlaylistSummary {
  id: number
  name: string
  description: string
  folderId: number | null
  position: number
  kind: 'manual' | 'smart'
  rules: SmartRules | null
  sort: SortSpec
  hasArtwork: boolean
  artworkVersion: number
  trackCount: number
  durationMs: number
  createdAt: number
  updatedAt: number
}

export interface PlaylistEntry {
  entryId: number
  trackId: number
  addedAt: number
}

export interface PlaylistDetail extends PlaylistSummary {
  entries: PlaylistEntry[]
}

export interface PlaylistsSnapshot {
  playlists: PlaylistSummary[]
  folders: PlaylistFolder[]
}

/* ───────────────────────────── Playback state ───────────────────────────── */

export type RepeatMode = 'off' | 'all' | 'one'

export type PlayContextType =
  | 'library'
  | 'playlist'
  | 'album'
  | 'artist'
  | 'genre'
  | 'favorites'
  | 'recent'
  | 'history'
  | 'search'
  | 'queue'
  | 'external'

export interface PlayContext {
  type: PlayContextType
  /** Playlist id for 'playlist'; album/artist/genre key otherwise. */
  id: string | number | null
  label: string
}

export interface QueueItem {
  uid: string
  trackId: number
  /** The playlist this item was started from → selects the playlist-specific volume profile. */
  playlistId: number | null
  /** Inserted manually by the user (Play next / Add to queue). */
  manual: boolean
  /** Position in the original (unshuffled) order. */
  order: number
}

export interface SavedSession {
  items: QueueItem[]
  index: number
  positionMs: number
  shuffle: boolean
  repeat: RepeatMode
  context: PlayContext | null
  savedAt: number
}

/** Broadcast from the main window to the mini player (and used for tray/thumbar state). */
export interface PlayerSnapshot {
  track: {
    id: number
    title: string
    artist: string
    album: string
    artworkId: string | null
    durationMs: number
    favorite: boolean
  } | null
  playing: boolean
  positionMs: number
  volume: number
  volumeSource: VolumeSource
  shuffle: boolean
  repeat: RepeatMode
  hasNext: boolean
  hasPrevious: boolean
}

export type PlayerCommand =
  | { type: 'toggle' }
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'next' }
  | { type: 'previous' }
  | { type: 'stop' }
  | { type: 'seek'; positionMs: number }
  | { type: 'seekBy'; deltaMs: number }
  | { type: 'volumeBy'; delta: number }
  | { type: 'setVolume'; volume: number }
  | { type: 'toggleShuffle' }
  | { type: 'cycleRepeat' }
  | { type: 'toggleFavorite' }
  | { type: 'openFiles'; paths: string[] }

export type VolumeSource = 'playlist' | 'track' | 'default'

/* ───────────────────────────── Statistics ───────────────────────────── */

export interface BeginPlayRequest {
  trackId: number
  playlistId: number | null
  durationMs: number
}

export interface UpdatePlayRequest {
  playId: number
  /** Total wall-clock milliseconds actually listened in this play (monotonic, not a delta). */
  listenedMs: number
  final?: { completed: boolean; skipped: boolean }
}

export interface RankedItem {
  key: string
  label: string
  sublabel?: string
  trackId?: number
  artworkId?: string | null
  plays: number
  listenedMs: number
}

export interface StatsDashboard {
  generatedAt: number
  totals: {
    listenedMs: number
    tracks: number
    playlists: number
    sessions: number
    plays: number
    artists: number
    avgSessionMs: number
  }
  periods: {
    todayMs: number
    weekMs: number
    monthMs: number
    yearMs: number
  }
  streak: { current: number; longest: number; lastDay: string | null }
  byHour: number[] // 24 entries, ms
  byWeekday: number[] // 7 entries Mon..Sun, ms
  monthly: { month: string; ms: number }[] // last 12 months, oldest first
  calendar: { day: string; ms: number }[] // last 371 days that have listening
  topTracks: RankedItem[]
  topArtists: RankedItem[]
  topAlbums: RankedItem[]
  topGenres: RankedItem[]
  recent: PlayHistoryItem[]
  playlists: PlaylistStatsRow[]
}

export interface PlaylistStatsRow {
  playlistId: number
  name: string
  listenedMs: number
  sessions: number
  avgSessionMs: number
  plays: number
}

export interface PlaylistStats {
  playlistId: number
  listenedMs: number
  sessions: number
  avgSessionMs: number
  plays: number
  mostPlayed: RankedItem | null
  leastPlayed: RankedItem | null
  tracks: RankedItem[]
  history: { sessionId: number; startedAt: number; endedAt: number; listenedMs: number; tracks: number }[]
}

export interface PlayHistoryItem {
  playId: number
  trackId: number | null
  title: string
  artist: string
  album: string
  artworkId: string | null
  playlistId: number | null
  playlistName: string | null
  startedAt: number
  listenedMs: number
  completed: boolean
  counted: boolean
}

/* ───────────────────────────── Import / download ───────────────────────────── */

export type AudioFormat = 'original' | 'mp3' | 'm4a' | 'opus' | 'ogg' | 'flac' | 'wav'
export type AudioQuality = 'best' | '320' | '256' | '192' | '128'

export interface UrlProbe {
  url: string
  kind: 'direct' | 'media' | 'playlist'
  title: string
  artist: string
  album: string
  durationMs: number | null
  thumbnail: string | null
  extractor: string | null
  entries: { url: string; title: string; durationMs: number | null }[]
  directMime: string | null
}

export interface DownloadRequest {
  url: string
  kind: 'direct' | 'media'
  title: string
  artist: string
  album: string
  format: AudioFormat
  quality: AudioQuality
  folder: string
  playlistId: number | null
}

export interface LocalImportRequest {
  paths: string[]
  mode: 'reference' | 'copy' | 'move'
  /** For video files: true = extract the audio track into the music folder, false = keep as video. */
  extractAudio: boolean
  format: AudioFormat
  quality: AudioQuality
  folder: string
  playlistId: number | null
}

export type ImportJobStatus = 'queued' | 'probing' | 'downloading' | 'processing' | 'importing' | 'done' | 'error' | 'canceled'

export interface ImportJob {
  id: string
  kind: 'url' | 'local'
  label: string
  source: string
  status: ImportJobStatus
  progress: number // 0..1, -1 = indeterminate
  speed: string | null
  eta: string | null
  message: string | null
  trackIds: number[]
  createdAt: number
  finishedAt: number | null
}

export interface ToolStatus {
  ffmpeg: { available: boolean; path: string | null; version: string | null; source: 'custom' | 'bundled' | 'system' | null }
  ytdlp: { available: boolean; path: string | null; version: string | null; source: 'custom' | 'managed' | 'system' | null }
}

/* ───────────────────────────── App ───────────────────────────── */

export interface AppInfo {
  version: string
  electron: string
  chrome: string
  platform: string
  userData: string
  dbPath: string
  defaultMusicFolder: string
  isPackaged: boolean
}

export interface DataUsage {
  databaseBytes: number
  artworkBytes: number
  artworkFiles: number
  plays: number
  tracks: number
}

export interface OpenDialogOptions {
  title?: string
  kind: 'audio' | 'media' | 'folder' | 'image' | 'playlist' | 'backup' | 'executable' | 'lyrics'
  multiple?: boolean
}
