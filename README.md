<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/png/resona-logo-horizontal-dark@2x.png">
    <img src="brand/png/resona-logo-horizontal-light@2x.png" alt="Resona" width="320">
  </picture>
</p>

A desktop music player for your own library, focused on consistent loudness, per-playlist volume and honest listening statistics.

Windows is the main target and the only one with a packaged installer. The code itself is cross-platform Electron.

![Resona's Songs view with the queue open](docs/screenshots/songs.png)

## Screenshots

The screenshots use a demo library of invented artists and generated cover art.

| | |
| --- | --- |
| ![Albums grid](docs/screenshots/albums.png) | ![A playlist with its own per-track volumes](docs/screenshots/playlist.png) |
| **Albums** | **Playlist** with per-playlist volumes (55% and 82% apply only here) |
| ![Now Playing with the visualizer](docs/screenshots/now-playing.png) | ![Listening statistics](docs/screenshots/statistics.png) |
| **Now Playing** with the visualizer | **Statistics**, counted only from audio that actually played |
| ![Loudness normalization presets](docs/screenshots/sound-settings.png) | ![Mini player](docs/screenshots/mini-player.png) |
| **Sound settings**: loudness normalization presets | **Mini player**, can stay on top |

## Download

Get the latest version from the [Releases page](../../releases/latest):

- **`Resona-Setup-1.0.1.exe`**: the installer. It installs for your Windows account only, needs no admin rights, and adds Start menu and desktop shortcuts.
- **`Resona-Portable-1.0.1.exe`**: a single file you can run without installing.

The builds are not code-signed, so Windows SmartScreen may warn on first launch. Choose **More info › Run anyway**.

After the first launch, add a music folder in **Settings › Library**, or drag files and folders onto the window. Loudness analysis then runs in the background.

To uninstall, use **Settings › Apps › Installed apps** in Windows. Your library data stays in `%APPDATA%\Resona` until you delete it.

## Requirements

- **Windows 10 or 11, 64-bit.**
- **Node.js 22.6 or newer**, only needed to build from source.
- **ffmpeg** is bundled (`ffmpeg-static`), so there is nothing to install for playback, loudness analysis or conversion.
- **yt-dlp** is optional and only used for link imports. Settings › Library can install an app-managed copy from the official GitHub releases, or you can point Resona at one you already have (for example `winget install yt-dlp`).

## Build from source

```powershell
git clone https://github.com/Issastu/Resona-Music-Player.git
```

```powershell
cd Resona-Music-Player
```

```powershell
npm install
```

```powershell
npm run dist
```

This writes the installer and the portable exe described under [Download](#download) to `dist\`.

## Develop

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the app with hot reload |
| `npm run build` | Builds into `out\` |
| `npm start` | Runs the built app |
| `npm run typecheck` | Type-checks the main and renderer code |
| `npm test` | Runs the unit tests (DSP maths, volume resolution, smart rules, stats, import helpers) |
| `npm run dist:dir` | Builds an unpacked app in `dist\win-unpacked` without an installer |

Set the `RESONA_USER_DATA` environment variable to a folder to run against separate data, for example a test library.

## Features

**Playback**
- Plays MP3, FLAC, WAV, AAC/M4A, OGG, Opus, WebM, MP4/MKV/MOV (with video) and more.
- Gapless playback and crossfade.
- 10-band EQ with presets, an output-device picker and playback speed.
- Sleep timer and a visualizer.
- Remembers the queue and position across restarts.

**Loudness**
- EBU R128 analysis of every track: integrated loudness, loudness range and true peak.
- Normalization presets Off / Low / Medium / High / Custom. They set the target LUFS, the true-peak ceiling, a maximum boost, compression and a look-ahead true-peak limiter. Gain is capped so a quiet track never clips.

**Volume**
- One value per track, resolved in this order: the playlist's value for that track, then the track's own value, then the default (70%).
- Values are never multiplied together, and changes fade in smoothly.
- Setting a volume inside one playlist never changes another playlist.

**Library**
- Watches folders, with fast rescans.
- All songs, albums, artists, genres, recently added, favorites and history.
- Search and filters.
- Metadata editing (optionally written back into the file) and artwork, including an online lookup via MusicBrainz / Cover Art Archive.
- Tools for duplicates, missing files and recently deleted tracks.

**Playlists**
- Manual playlists with folders, drag-and-drop reordering, artwork, descriptions and custom sort.
- Rule-based smart playlists.
- M3U8 export and import.

**Import**
- Local files and folders.
- Direct audio links, and video-site links where the site allows downloads, via yt-dlp.
- Choose format and quality, edit tags, pick a destination folder and a playlist, with a per-job progress view.
- No DRM or paywall circumvention, and no cookies or accounts are passed to yt-dlp.

**Statistics**
- Counted only from audio that actually played. Paused time and seeking don't count.
- A track counts as a play after 30 s or half its length, whichever is shorter.
- Totals, top tracks / artists / albums / genres, streaks, a listening calendar, per-hour, per-day and per-month charts, and per-playlist reports.

**Extras**
- Mini player that can stay on top.
- Tray menu, media keys and global shortcuts.
- Lyrics: embedded, `.lrc` files, or synced lyrics from LRCLIB.
- Track-change notifications.
- Backup and restore.
- Light, dark and system themes; accent colors; compact mode.
- English, Spanish, French and German.

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| Space | Play / pause |
| Ctrl+← / Ctrl+→ | Previous / next |
| Shift+← / Shift+→ | Seek 10 s |
| Ctrl+↑ / Ctrl+↓ | Volume |
| M | Mute |
| Ctrl+S / Ctrl+R | Shuffle / repeat |
| Ctrl+F | Search |
| Ctrl+L | Favorite the playing track |
| Ctrl+Q | Queue panel |
| Ctrl+Shift+L | Lyrics |
| Ctrl+Shift+M | Mini player |
| Ctrl+I | Track info |
| Ctrl+N | New playlist |
| Alt+← / Alt+→ | Back / forward |
| Ctrl+, | Settings |
| Ctrl+Alt+Space / ← / → / ↑ / ↓ | Global (works in any app): play, previous, next, volume |
| Media keys | Play, pause, next, previous |

The full list is in Settings › Shortcuts.

## Where data lives

Everything is local, in `%APPDATA%\Resona`:

| Path | Contents |
| --- | --- |
| `resona.db` | Library, playlists, volume profiles, history and settings (SQLite) |
| `artwork\` | Artwork cache |
| `backups\` | Backups made from Settings › Privacy & data |
| `bin\` | The app-managed yt-dlp, if installed |

Your music files are only changed when you ask for it:
- editing tags with "Write tags to files" on,
- moving deleted tracks to the Recycle Bin,
- importing into a folder.

## Network use

Resona works fully offline. It connects only for features you use:

| Feature | Service | When |
| --- | --- | --- |
| Online artwork | `musicbrainz.org`, `coverartarchive.org` | Only when you ask for it, or when automatic artwork is on |
| Synced lyrics | `lrclib.net` | Only when online lyrics are on |
| Installing yt-dlp | `github.com/yt-dlp/yt-dlp` | Only when you click Install |
| Link imports | The site you paste | Only for that link |

Requests carry a generic `Resona/1.0.1` user agent and no personal data.

## Project layout

```
src/
  main/        Electron main process: database, library scanner, analysis, import, playlists, stats, system integration
  preload/     The typed bridge exposed to the UI as window.resona
  renderer/    React UI
    src/audio/       Web Audio engine (decks, DSP worklets, EQ) and the player controller
    src/views/       Pages
    src/components/  Shared components
  shared/      Types and pure logic used by both sides (settings, volume resolution, smart rules)
tests/         node:test unit tests
brand/         Logo, symbol and app-icon sources (SVG) and the brand sheet
build/         Icons used for packaging
scripts/       Icon generation (node scripts/build-icons.mjs)
```

## License

[MIT](LICENSE)
