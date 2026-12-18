export interface Migration {
  version: number
  sql: string
}

const V1 = /* sql */ `
CREATE TABLE app_state (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE library_folders (
  id       INTEGER PRIMARY KEY,
  path     TEXT NOT NULL UNIQUE COLLATE NOCASE,
  added_at INTEGER NOT NULL
);

CREATE TABLE tracks (
  id             INTEGER PRIMARY KEY,
  path           TEXT NOT NULL UNIQUE COLLATE NOCASE,
  folder_id      INTEGER REFERENCES library_folders(id) ON DELETE SET NULL,
  file_size      INTEGER NOT NULL DEFAULT 0,
  file_mtime     INTEGER NOT NULL DEFAULT 0,
  title          TEXT NOT NULL DEFAULT '',
  artist         TEXT NOT NULL DEFAULT '',
  album          TEXT NOT NULL DEFAULT '',
  album_artist   TEXT NOT NULL DEFAULT '',
  genre          TEXT NOT NULL DEFAULT '',
  year           INTEGER,
  track_no       INTEGER,
  disc_no        INTEGER,
  duration_ms    INTEGER NOT NULL DEFAULT 0,
  codec          TEXT,
  container      TEXT,
  sample_rate    INTEGER,
  bit_depth      INTEGER,
  bitrate        INTEGER,
  channels       INTEGER,
  lossless       INTEGER NOT NULL DEFAULT 0,
  is_video       INTEGER NOT NULL DEFAULT 0,
  artwork_id     TEXT,
  artwork_custom INTEGER NOT NULL DEFAULT 0,
  favorite       INTEGER NOT NULL DEFAULT 0,
  volume         REAL CHECK (volume IS NULL OR (volume >= 0 AND volume <= 1)),
  play_count     INTEGER NOT NULL DEFAULT 0,
  skip_count     INTEGER NOT NULL DEFAULT 0,
  last_played_at INTEGER,
  listened_ms    INTEGER NOT NULL DEFAULT 0,
  added_at       INTEGER NOT NULL,
  missing        INTEGER NOT NULL DEFAULT 0,
  deleted_at     INTEGER,
  quick_hash     TEXT,
  loudness_lufs  REAL,
  true_peak_dbtp REAL,
  loudness_range REAL,
  analyzed_at    INTEGER,
  analysis_error TEXT,
  contour        TEXT,
  rg_gain_db     REAL,
  rg_peak        REAL,
  source_url     TEXT,
  meta_edited    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_tracks_folder   ON tracks(folder_id);
CREATE INDEX idx_tracks_deleted  ON tracks(deleted_at);
CREATE INDEX idx_tracks_hash     ON tracks(quick_hash);
CREATE INDEX idx_tracks_analysis ON tracks(analyzed_at);

-- Files the user removed from the library permanently while keeping them on disk: scans skip them.
CREATE TABLE excluded_paths (
  path        TEXT PRIMARY KEY COLLATE NOCASE,
  excluded_at INTEGER NOT NULL
);

CREATE TABLE lyrics (
  track_id   INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
  text       TEXT NOT NULL,
  synced     INTEGER NOT NULL DEFAULT 0,
  source     TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE playlist_folders (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  position   INTEGER NOT NULL,
  collapsed  INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE playlists (
  id              INTEGER PRIMARY KEY,
  name            TEXT NOT NULL,
  description     TEXT NOT NULL DEFAULT '',
  folder_id       INTEGER REFERENCES playlist_folders(id) ON DELETE SET NULL,
  position        INTEGER NOT NULL,
  kind            TEXT NOT NULL DEFAULT 'manual' CHECK (kind IN ('manual', 'smart')),
  rules           TEXT,
  sort            TEXT NOT NULL DEFAULT '{"field":"manual","dir":"asc"}',
  artwork         BLOB,
  artwork_version INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

CREATE TABLE playlist_tracks (
  id          INTEGER PRIMARY KEY,
  playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  track_id    INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL,
  added_at    INTEGER NOT NULL
);
CREATE INDEX idx_pt_playlist ON playlist_tracks(playlist_id, position);
CREATE INDEX idx_pt_track    ON playlist_tracks(track_id);

-- Playlist-specific volume profile: one value per (playlist, track). Never shared between playlists.
CREATE TABLE playlist_track_volumes (
  playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  track_id    INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  volume      REAL NOT NULL CHECK (volume >= 0 AND volume <= 1),
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (playlist_id, track_id)
) WITHOUT ROWID;

-- Statistics -----------------------------------------------------------------

CREATE TABLE listening_sessions (
  id             INTEGER PRIMARY KEY,
  started_at     INTEGER NOT NULL,
  last_active_at INTEGER NOT NULL,
  listened_ms    INTEGER NOT NULL DEFAULT 0,
  plays          INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE playlist_sessions (
  id             INTEGER PRIMARY KEY,
  playlist_id    INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  started_at     INTEGER NOT NULL,
  last_active_at INTEGER NOT NULL,
  listened_ms    INTEGER NOT NULL DEFAULT 0,
  plays          INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_ps_playlist ON playlist_sessions(playlist_id, started_at);

CREATE TABLE plays (
  id                  INTEGER PRIMARY KEY,
  track_id            INTEGER REFERENCES tracks(id) ON DELETE SET NULL,
  playlist_id         INTEGER REFERENCES playlists(id) ON DELETE SET NULL,
  session_id          INTEGER REFERENCES listening_sessions(id) ON DELETE SET NULL,
  playlist_session_id INTEGER REFERENCES playlist_sessions(id) ON DELETE SET NULL,
  started_at          INTEGER NOT NULL,
  last_update_at      INTEGER NOT NULL,
  listened_ms         INTEGER NOT NULL DEFAULT 0,
  duration_ms         INTEGER NOT NULL DEFAULT 0,
  counted             INTEGER NOT NULL DEFAULT 0,
  completed           INTEGER NOT NULL DEFAULT 0,
  skipped             INTEGER NOT NULL DEFAULT 0,
  finalized           INTEGER NOT NULL DEFAULT 0,
  title               TEXT NOT NULL DEFAULT '',
  artist              TEXT NOT NULL DEFAULT '',
  album               TEXT NOT NULL DEFAULT '',
  genre               TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_plays_started  ON plays(started_at);
CREATE INDEX idx_plays_track    ON plays(track_id);
CREATE INDEX idx_plays_playlist ON plays(playlist_id);
CREATE INDEX idx_plays_psession ON plays(playlist_session_id);

-- Listening time bucketed by local calendar day and hour, filled as playback actually happens.
CREATE TABLE listening_hours (
  day         TEXT NOT NULL,
  hour        INTEGER NOT NULL CHECK (hour BETWEEN 0 AND 23),
  listened_ms INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, hour)
) WITHOUT ROWID;
`

export const MIGRATIONS: Migration[] = [{ version: 1, sql: V1 }]
