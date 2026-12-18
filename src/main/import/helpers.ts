/**
 * Pure helpers for the import / download backend: file naming, yt-dlp and ffmpeg argument building,
 * output parsing and error mapping. No Electron and no filesystem access, so they can be unit-tested
 * with plain `node --test` (see tests/import.test.ts). Only type imports from the rest of the app.
 */
import { join } from 'node:path'
import type { AudioFormat, AudioQuality, UrlProbe } from '@shared/types'

export const MAX_FILE_NAME_LENGTH = 150
export const MAX_PLAYLIST_ENTRIES = 500
export const MAX_DIRECT_BYTES = 2 * 1024 * 1024 * 1024
export const MAX_THUMBNAIL_BYTES = 5 * 1024 * 1024

export const YTDLP_MISSING = 'yt-dlp is not installed — install it in Settings › Library.'
export const FFMPEG_MISSING = 'ffmpeg is not available — set its location in Settings › Library.'

/** Thrown (and recognised by the job runner) when the user cancels a job. */
export class CanceledError extends Error {
  constructor() {
    super('Canceled')
    this.name = 'CanceledError'
  }
}

/** A short, human message for any error (Node fs error codes included). */
export function describeError(err: unknown): string {
  const code = typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : ''
  switch (code) {
    case 'ENOSPC':
      return 'The disk is full.'
    case 'EACCES':
    case 'EPERM':
      return 'Permission denied.'
    case 'EBUSY':
      return 'The file is in use by another program.'
    case 'ENOENT':
      return 'The file or folder no longer exists.'
    case 'EROFS':
      return 'The destination is read-only.'
    case 'ENAMETOOLONG':
      return 'The file path is too long.'
  }
  const msg = err instanceof Error ? err.message : typeof err === 'string' ? err : ''
  return msg ? shorten(msg, 300) : 'Something went wrong.'
}

/** Electron `net` / fetch failures → a short sentence. */
export function describeNetError(message: string): string {
  const m = message ?? ''
  if (/TimeoutError|timed? ?out|ERR_TIMED_OUT/i.test(m)) return 'The server took too long to respond.'
  if (/ERR_CERT|CERT_|certificate|SSL/i.test(m)) return 'The server’s security certificate isn’t valid.'
  if (/ERR_TOO_MANY_REDIRECTS/i.test(m)) return 'The link redirects too many times.'
  if (
    /ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ERR_CONNECTION_|ERR_ADDRESS_UNREACHABLE|ERR_PROXY|ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|fetch failed|Failed to fetch/i.test(
      m
    )
  ) {
    return 'Couldn’t reach the server — check the link and your internet connection.'
  }
  return m ? shorten(m.replace(/^net::/, ''), 200) : 'The download failed.'
}

export function httpStatusMessage(status: number): string {
  if (status === 404 || status === 410) return `The file was not found on the server (HTTP ${status}).`
  if (status === 401 || status === 403) return `The server refused access to this file (HTTP ${status}).`
  if (status === 429) return 'The server is limiting requests right now. Try again later.'
  if (status >= 500) return `The server had a problem (HTTP ${status}). Try again later.`
  return `The server returned HTTP ${status}.`
}

/* ───────────────────────────── File names ───────────────────────────── */

const RESERVED_NAME = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i
// C0/C1 control characters plus bidi overrides/isolates (file-name spoofing like "‮3pm.exe").
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g

/** True for names Windows reserves for devices (CON, NUL, COM1…), with or without an extension. */
export function isReservedWindowsName(name: string): boolean {
  return RESERVED_NAME.test(name.split('.')[0].trim())
}

/**
 * Turns arbitrary text (a song title, "Artist - Title"…) into a file-name stem that is valid on Windows,
 * macOS and Linux: no `<>:"/\|?*` or control characters, no leading dots (hidden files are skipped by the
 * library scanner), no trailing dots/spaces, at most 150 UTF-16 units, never a reserved device name.
 */
export function sanitizeFileName(raw: string, fallback = 'Untitled'): string {
  let s = String(raw ?? '').normalize('NFC')
  s = s
    .replace(CONTROL_CHARS, ' ')
    .replace(/"/g, "'")
    .replace(/[/\\|]/g, '-')
    .replace(/:/g, ' - ')
    .replace(/[<>?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+/, '')
    .replace(/[.\s]+$/, '')
  if (s.length > MAX_FILE_NAME_LENGTH) {
    s = s.slice(0, MAX_FILE_NAME_LENGTH)
    // Never cut a surrogate pair in half.
    if (/[\ud800-\udbff]$/.test(s)) s = s.slice(0, -1)
    s = s.replace(/[.\s]+$/, '')
  }
  if (!s) s = fallback && fallback !== 'Untitled' ? sanitizeFileName(fallback) : 'Untitled'
  if (isReservedWindowsName(s)) s = `_${s}`
  return s
}

/** "Artist - Title" (or just the title when it already starts with the artist), sanitised. */
export function buildStem(artist: string, title: string, fallback = 'Untitled'): string {
  const a = (artist ?? '').replace(/\s+/g, ' ').trim()
  const t = (title ?? '').replace(/\s+/g, ' ').trim()
  let name: string
  if (!t) name = a
  else if (!a) name = t
  else if (t.toLowerCase().startsWith(a.toLowerCase()) && /^\s*[-–—:|~]/.test(t.slice(a.length))) name = t
  else name = `${a} - ${t}`
  return sanitizeFileName(name, fallback)
}

/** "song.mp3" → { stem: "song", ext: "mp3" }. The extension is lower-cased, without the dot. */
export function splitFileName(name: string): { stem: string; ext: string } {
  const dot = name.lastIndexOf('.')
  if (dot <= 0 || dot === name.length - 1) return { stem: name, ext: '' }
  return { stem: name.slice(0, dot), ext: name.slice(dot + 1).toLowerCase() }
}

/** n = 1 → "stem.ext", n ≥ 2 → "stem (n).ext". */
export function numberedFileName(stem: string, ext: string, n: number): string {
  const base = n <= 1 ? stem : `${stem} (${n})`
  return ext ? `${base}.${ext}` : base
}

/** First of "stem.ext", "stem (2).ext", "stem (3).ext"… for which `taken(name)` is false. */
export function uniqueFileName(stem: string, ext: string, taken: (name: string) => boolean, max = 9999): string {
  for (let n = 1; n <= max; n++) {
    const name = numberedFileName(stem, ext, n)
    if (!taken(name)) return name
  }
  throw new Error(`Too many files named "${stem}" already exist in this folder.`)
}

/** yt-dlp output template for `<dir>/<stem>.<ext>`; literal `%` must be doubled in templates. */
export function ytDlpOutputTemplate(dir: string, stem: string): string {
  const esc = (s: string): string => s.replace(/%/g, '%%')
  return join(esc(dir), `${esc(stem)}.%(ext)s`)
}

export function filesLabel(n: number): string {
  return `${n} file${n === 1 ? '' : 's'}`
}

function shorten(s: string, max: number): string {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

/** "3 files could not be imported: a.mp3 (reason); b.mp4 (reason); c.ogg (reason); and 2 more" */
export function summarizeFailures(failures: { name: string; reason: string }[], show = 3): string | null {
  if (!failures.length) return null
  const list = failures
    .slice(0, show)
    .map((f) => `${f.name} (${shorten(f.reason.replace(/\.$/, ''), 80)})`)
    .join('; ')
  const more = failures.length > show ? `; and ${failures.length - show} more` : ''
  return `${filesLabel(failures.length)} could not be imported: ${list}${more}`
}

/* ───────────────────────────── URLs & MIME types ───────────────────────────── */

/**
 * Validates a user-supplied link. Accepts only http(s) (a bare "example.com/…" gets https://), rejects
 * file:, data:, javascript: and links with embedded credentials. Throws an Error with a human message.
 */
export function parseHttpUrl(raw: unknown): URL {
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('Paste a link to import.')
  let s = raw.trim()
  if (s.length > 4096) throw new Error('That link is too long.')
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/|$)/i.test(s)) s = `https://${s}`
  let u: URL
  try {
    u = new URL(s)
  } catch {
    throw new Error("That doesn't look like a valid link.")
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Only http:// and https:// links can be imported.')
  if (u.username || u.password) throw new Error('Links that contain a user name or password are not supported.')
  if (!u.hostname) throw new Error("That doesn't look like a valid link.")
  return u
}

export function isHttpUrl(s: unknown): s is string {
  if (typeof s !== 'string') return false
  try {
    const u = new URL(s)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

/** Playlist / manifest types that look like audio but are not a media file. */
const MANIFEST_MIME = /mpegurl|x-scpls|dash\+xml|vnd\.apple|x-ms-asf|x-ms-wax|x-ms-wvx|x-pn-realaudio|smil/i

/** Normalised media MIME type (audio/*, video/*, application/ogg), or null for anything else. */
export function mediaMimeType(contentType: string | null | undefined): string | null {
  const mime = (contentType ?? '').split(';')[0].trim().toLowerCase()
  if (!mime || MANIFEST_MIME.test(mime)) return null
  if (mime.startsWith('audio/') || mime.startsWith('video/') || mime === 'application/ogg') return mime
  return null
}

const EXT_BY_MIME: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mpeg3': 'mp3',
  'audio/x-mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/aacp': 'aac',
  'audio/x-aac': 'aac',
  'audio/ogg': 'ogg',
  'audio/vorbis': 'ogg',
  'application/ogg': 'ogg',
  'audio/opus': 'opus',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
  'audio/wav': 'wav',
  'audio/wave': 'wav',
  'audio/x-wav': 'wav',
  'audio/vnd.wave': 'wav',
  'audio/webm': 'weba',
  'video/mp4': 'mp4',
  'video/x-m4v': 'm4v',
  'video/webm': 'webm',
  'video/x-matroska': 'mkv',
  'video/quicktime': 'mov'
}

export function extFromMime(mime: string | null | undefined): string | null {
  const m = (mime ?? '').split(';')[0].trim().toLowerCase()
  return EXT_BY_MIME[m] ?? null
}

function lastPathSegment(url: string): string {
  try {
    const seg = new URL(url).pathname.split('/').filter(Boolean).pop() ?? ''
    try {
      return decodeURIComponent(seg)
    } catch {
      return seg
    }
  } catch {
    return ''
  }
}

/** The URL path's file extension if it is one of `mediaExtensions`, else null. */
export function mediaExtFromUrl(url: string, mediaExtensions: readonly string[]): string | null {
  const ext = splitFileName(lastPathSegment(url)).ext
  return ext && mediaExtensions.includes(ext) ? ext : null
}

/** "My_Song.ogg" → "My Song" (underscores only become spaces when the name has no spaces). */
export function titleFromFileName(name: string): string {
  let stem = splitFileName(name ?? '').stem.trim()
  if (stem && !stem.includes(' ')) stem = stem.replace(/_+/g, ' ').trim()
  return stem
}

/** Decoded file name of the URL path without its extension ("My_Song.ogg" → "My Song"), else the host. */
export function titleFromUrl(url: string): string {
  const stem = titleFromFileName(lastPathSegment(url))
  if (stem) return stem
  try {
    return new URL(url).hostname
  } catch {
    return 'Download'
  }
}

/** File name from a Content-Disposition header (RFC 6266 / 5987), without directories. */
export function filenameFromContentDisposition(header: string | null | undefined): string | null {
  if (!header) return null
  let name: string | null = null
  const star = /filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i.exec(header)
  if (star) {
    try {
      name = decodeURIComponent(star[2].trim().replace(/^"|"$/g, ''))
    } catch {
      name = null
    }
  }
  if (!name) {
    const plain = /filename\s*=\s*("([^"]*)"|[^;]+)/i.exec(header)
    if (plain) name = (plain[2] ?? plain[1]).trim()
  }
  if (!name) return null
  name = name.split(/[\\/]/).pop()?.trim() ?? ''
  return name || null
}

/* ───────────────────────────── yt-dlp ───────────────────────────── */

const PROGRESS_TAG = 'RESONA_PROGRESS '
const PP_TAG = 'RESONA_PP '
const FILE_TAG = 'RESONA_FILE '
const INFO_TAG = 'RESONA_INFO '

export function buildYtDlpProbeArgs(url: string): string[] {
  return [
    '--ignore-config',
    '-J',
    '--flat-playlist',
    '--no-warnings',
    '--playlist-end',
    String(MAX_PLAYLIST_ENTRIES),
    '--socket-timeout',
    '20',
    '--',
    url
  ]
}

/** yt-dlp's `--audio-format` value for one of our formats. */
export function ytDlpAudioFormat(format: AudioFormat): string {
  switch (format) {
    case 'original':
      return 'best'
    case 'ogg':
      return 'vorbis'
    default:
      return format
  }
}

export interface YtDlpDownloadOptions {
  url: string
  /** Output template, see ytDlpOutputTemplate(). */
  output: string
  /** Directory containing ffmpeg (and ffprobe if available), or null to let yt-dlp search PATH. */
  ffmpegLocation: string | null
  format: AudioFormat
  quality: AudioQuality
}

/**
 * Arguments for an audio download. Deliberately never includes cookies, credentials,
 * --cookies-from-browser, geo-bypass or any DRM/paywall circumvention; --ignore-config keeps a user's
 * yt-dlp config file from adding such flags (or breaking our output parsing).
 */
export function buildYtDlpDownloadArgs(o: YtDlpDownloadOptions): string[] {
  const args = [
    '--ignore-config',
    '--no-playlist',
    '--newline',
    '--progress',
    '--progress-template',
    `download:${PROGRESS_TAG}%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s`,
    '--progress-template',
    `postprocess:${PP_TAG}%(progress.postprocessor)s|%(progress.status)s`,
    // `j` = JSON with non-ASCII escaped: immune to the Windows console code page.
    '--print',
    `after_move:${FILE_TAG}%(filepath)j`,
    '--print',
    `after_move:${INFO_TAG}%(.{title,track,artist,creator,uploader,channel,album})j`,
    // A live stream would never finish downloading (the probe refuses them too; this covers playlist entries).
    '--match-filters',
    '!is_live',
    '--no-mtime',
    '--socket-timeout',
    '30',
    '-o',
    o.output,
    '--write-thumbnail',
    '--convert-thumbnails',
    'jpg',
    '--embed-metadata'
  ]
  if (o.ffmpegLocation) args.push('--ffmpeg-location', o.ffmpegLocation)
  if (o.format === 'original') {
    args.push('-f', 'bestaudio/best', '-x', '--audio-format', 'best')
  } else {
    // Prefer a source that needs no re-encoding when the site offers one.
    const select =
      o.format === 'm4a' ? 'bestaudio[ext=m4a]/bestaudio/best' : o.format === 'opus' ? 'bestaudio[acodec=opus]/bestaudio/best' : 'bestaudio/best'
    args.push('-f', select, '-x', '--audio-format', ytDlpAudioFormat(o.format))
    if (o.format !== 'flac' && o.format !== 'wav') args.push('--audio-quality', o.quality === 'best' ? '0' : `${o.quality}K`)
  }
  args.push('--', o.url)
  return args
}

export type YtDlpEvent =
  | { type: 'progress'; progress: number | null; speed: string | null; eta: string | null }
  | { type: 'postprocess'; name: string; status: string }
  | { type: 'file'; path: string }
  | { type: 'info'; info: Record<string, unknown> }
  | { type: 'error'; message: string }

const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g

export function stripAnsi(s: string): string {
  return (s ?? '').replace(ANSI, '')
}

/** " 42.3%" → 0.423; "NA", "Unknown %", "" → null. */
export function parsePercent(s: string): number | null {
  const m = /(\d+(?:[.,]\d+)?)\s*%/.exec(s ?? '')
  if (!m) return null
  const v = Number.parseFloat(m[1].replace(',', '.'))
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v / 100)) : null
}

/** Speed / ETA strings: trimmed, or null for "NA", "N/A", "Unknown", "Unknown B/s", "None"… */
export function cleanProgressField(s: string): string | null {
  const t = (s ?? '').replace(ANSI, '').trim()
  if (!t || /^(n\/?a|none|null|-+)$/i.test(t) || /unknown/i.test(t)) return null
  return t
}

const PP_LINE = /^\[(ExtractAudio|Metadata|EmbedThumbnail|Fixup\w*|Merger|VideoConvertor|VideoRemuxer|ModifyChapters|SplitChapters)\]/

/** Parses one line of yt-dlp output (stdout or stderr) produced with buildYtDlpDownloadArgs(). */
export function parseYtDlpLine(raw: string): YtDlpEvent | null {
  const line = (raw ?? '').replace(ANSI, '').trim()
  if (!line) return null
  let i = line.indexOf(PROGRESS_TAG)
  if (i >= 0) {
    const [p = '', s = '', e = ''] = line.slice(i + PROGRESS_TAG.length).split('|')
    return { type: 'progress', progress: parsePercent(p), speed: cleanProgressField(s), eta: cleanProgressField(e) }
  }
  i = line.indexOf(PP_TAG)
  if (i >= 0) {
    const [name = '', status = ''] = line.slice(i + PP_TAG.length).split('|')
    return { type: 'postprocess', name: name.trim(), status: status.trim() }
  }
  i = line.indexOf(FILE_TAG)
  if (i >= 0) {
    const rest = line.slice(i + FILE_TAG.length).trim()
    if (rest.startsWith('"')) {
      try {
        const p = JSON.parse(rest) as unknown
        if (typeof p === 'string' && p) return { type: 'file', path: p }
      } catch {
        /* fall through to the raw value */
      }
    }
    return rest && rest !== 'NA' && rest !== 'null' ? { type: 'file', path: rest } : null
  }
  i = line.indexOf(INFO_TAG)
  if (i >= 0) {
    try {
      const v = JSON.parse(line.slice(i + INFO_TAG.length)) as unknown
      if (v && typeof v === 'object' && !Array.isArray(v)) return { type: 'info', info: v as Record<string, unknown> }
    } catch {
      /* ignore */
    }
    return null
  }
  if (/^ERROR:/i.test(line)) return { type: 'error', message: line.replace(/^ERROR:\s*/i, '') }
  const pp = PP_LINE.exec(line)
  if (pp) return { type: 'postprocess', name: pp[1], status: 'started' }
  return null
}

/** Post-processors that run after the download (ThumbnailsConvertor runs before it and is ignored). */
export function isPostDownloadProcessor(name: string): boolean {
  return /^(ExtractAudio|FFmpegExtractAudio|Metadata|FFmpegMetadata|EmbedThumbnail|Fixup\w*|FFmpegFixup\w*|Merger|FFmpegMerger|VideoConvertor|VideoRemuxer|MoveFiles)/i.test(
    name
  )
}

const ERROR_RULES: [RegExp, string][] = [
  [/\bDRM\b/i, 'This media is DRM-protected, so Resona can’t download it.'],
  [/Unsupported URL|no suitable (?:info)?extractor/i, 'This site isn’t supported.'],
  [/is not a valid URL|Unsupported URL scheme|Invalid URL/i, 'That doesn’t look like a valid link.'],
  [/confirm you(?:'|’)?re not a bot/i, 'The site asked to confirm you’re not a bot. Try again later.'],
  [/confirm your age|age[- ]restricted|inappropriate for some users/i, 'This media is age-restricted and needs a signed-in account, which Resona doesn’t use.'],
  [/(?:ffmpeg|ffprobe)[^\n]*not (?:found|installed)|ffmpeg is not installed/i, 'ffmpeg is required but was not found — set its location in Settings › Library.'],
  [
    /available in your country|geo[- ]?restrict|blocked it in your country|not available from your location|in your region/i,
    'This media isn’t available in your region.'
  ],
  [/live event will begin|premieres? in|is upcoming/i, 'This stream or premiere hasn’t started yet.'],
  [
    /private video|video is private|video unavailable|is unavailable|isn't available|has been removed|been deleted|no longer available|has been terminated|does not exist|HTTP Error 404|HTTP Error 410|404: Not Found/i,
    'This video is private or unavailable.'
  ],
  [
    /members[- ]only|join this channel|only available (?:to|for) (?:members|subscribers|registered users|premium)|requires? (?:a )?(?:subscription|payment|purchase)|needs? to be purchased|paid content|login required|you need to log ?in|requires authentication|use --cookies/i,
    'This media needs a signed-in or paid account, which Resona doesn’t use.'
  ],
  [/HTTP Error 429|Too Many Requests/i, 'The site is limiting requests right now. Try again in a while.'],
  [/HTTP Error 403|Forbidden/i, 'The site refused the download (HTTP 403). Updating yt-dlp in Settings › Library often fixes this.'],
  [/Requested format is not available|No video formats found|no formats|There'?s no (?:video|audio)|No media found/i, 'No downloadable audio was found at this link.'],
  [
    /Unable to extract|Unable to (?:find|parse)|Failed to parse JSON|KeyError|IndexError/i,
    'No media could be found on this page. If the link works in a browser, updating yt-dlp in Settings › Library may help.'
  ],
  [/No space left on device|Errno 28|disk (?:is )?full/i, 'The disk is full.'],
  [/Permission denied|Errno 13|Access is denied/i, 'Resona couldn’t write the file (permission denied).'],
  [
    /getaddrinfo failed|Failed to resolve|Name or service not known|nodename nor servname|Temporary failure in name resolution|Unable to download (?:webpage|API page|JSON metadata)|Connection refused|Network is unreachable|timed out|Connection reset|RemoteDisconnected|Connection aborted|SSL: |CERTIFICATE_VERIFY_FAILED|Unable to connect/i,
    'Couldn’t reach the site — check the link and your internet connection.'
  ]
]

/** Turns yt-dlp's stderr into one short, human sentence. */
export function mapYtDlpError(output: string): string {
  const text = (output ?? '').replace(ANSI, '')
  const errorLines = text.split(/\r?\n/).filter((l) => /^\s*ERROR:/i.test(l))
  const haystack = errorLines.length ? errorLines.join('\n') : text
  for (const [re, message] of ERROR_RULES) if (re.test(haystack)) return message
  const last = (errorLines.pop() ?? text.trim().split(/\r?\n/).pop() ?? '')
    .replace(/^\s*ERROR:\s*/i, '')
    .replace(/^\[[^\]]+\]\s*(?:[^\s:]+:\s*)?/, '')
    .replace(/;?\s*please report this issue[\s\S]*$/i, '')
    .replace(/\s*Confirm you are on the latest version[\s\S]*$/i, '')
    .trim()
  if (!last) return 'yt-dlp failed without saying why.'
  const short = shorten(last, 160)
  return /[.!?…]$/.test(short) ? short : `${short}.`
}

/** How to update a yt-dlp that Resona didn't install. */
export function ytDlpUpdateHint(path: string, source: 'custom' | 'managed' | 'system' | null, platform: string = process.platform): string {
  const p = path.toLowerCase().replace(/\\/g, '/')
  let cmd: string
  if (p.includes('/winget/')) cmd = 'winget upgrade yt-dlp'
  else if (p.includes('/scoop/')) cmd = 'scoop update yt-dlp'
  else if (p.includes('/chocolatey/')) cmd = 'choco upgrade yt-dlp'
  else if (p.includes('/pipx/')) cmd = 'pipx upgrade yt-dlp'
  else if (/\/(python[^/]*|site-packages|scripts)\//.test(p) || p.includes('/.local/bin/')) cmd = 'pip install -U yt-dlp'
  else if (p.includes('/homebrew/') || p.includes('/cellar/') || p.startsWith('/opt/homebrew/')) cmd = 'brew upgrade yt-dlp'
  else cmd = platform === 'win32' ? 'winget upgrade yt-dlp' : platform === 'darwin' ? 'brew upgrade yt-dlp' : 'pip install -U yt-dlp'
  const which = source === 'custom' ? 'the yt-dlp selected in Settings › Library' : 'this copy of yt-dlp'
  return `Resona didn’t install ${which} (${path}), so it can’t update it. Update it with the tool that installed it, e.g. "${cmd}".`
}

/* ───────────────────────────── Probe result mapping ───────────────────────────── */

function asObject(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

function strList(v: unknown): string {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && Boolean(x.trim())).join(', ') : ''
}

/** Seconds (float) → integer milliseconds, or null. */
export function secondsToMs(v: unknown): number | null {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n * 1000) : null
}

function pickThumbnail(o: Record<string, unknown>): string | null {
  const direct = str(o.thumbnail)
  if (direct.startsWith('https://')) return direct
  if (Array.isArray(o.thumbnails)) {
    // yt-dlp sorts thumbnails worst → best.
    for (let i = o.thumbnails.length - 1; i >= 0; i--) {
      const url = str(asObject(o.thumbnails[i])?.url)
      if (url.startsWith('https://')) return url
    }
  }
  return null
}

export interface MappedProbe {
  probe: UrlProbe
  /** Remote thumbnail to cache locally (never handed to the renderer as-is). */
  thumbnailUrl: string | null
  liveStatus: 'live' | 'upcoming' | null
  hasDrm: boolean
}

/** Maps `yt-dlp -J --flat-playlist` output to a UrlProbe (thumbnail left null for the caller). */
export function mapYtDlpInfo(info: unknown, url: string): MappedProbe {
  const o = asObject(info)
  if (!o) throw new Error('No media was found at this link.')
  const extractor = str(o.extractor_key) || str(o.extractor) || null
  const live = o.is_live === true || o.live_status === 'is_live' ? 'live' : o.live_status === 'is_upcoming' ? 'upcoming' : null
  if (o._type === 'playlist' || Array.isArray(o.entries)) {
    const entries: UrlProbe['entries'] = []
    const raw = Array.isArray(o.entries) ? o.entries : []
    for (const item of raw) {
      if (entries.length >= MAX_PLAYLIST_ENTRIES) break
      const e = asObject(item)
      if (!e) continue
      const entryUrl = [e.url, e.webpage_url, e.original_url].find(isHttpUrl)
      if (!entryUrl) continue
      entries.push({
        url: entryUrl,
        title: str(e.title) || str(e.track) || `Track ${entries.length + 1}`,
        durationMs: secondsToMs(e.duration)
      })
    }
    return {
      probe: {
        url,
        kind: 'playlist',
        title: str(o.title) || 'Playlist',
        artist: str(o.uploader) || str(o.channel) || str(o.creator) || '',
        album: '',
        durationMs: null,
        thumbnail: null,
        extractor,
        entries,
        directMime: null
      },
      thumbnailUrl: pickThumbnail(o),
      liveStatus: null,
      hasDrm: false
    }
  }
  return {
    probe: {
      url,
      kind: 'media',
      title: str(o.track) || str(o.title) || str(o.fulltitle) || titleFromUrl(url),
      artist: str(o.artist) || strList(o.artists) || str(o.creator) || strList(o.creators) || str(o.uploader) || str(o.channel) || '',
      album: str(o.album),
      durationMs: secondsToMs(o.duration),
      thumbnail: null,
      extractor,
      entries: [],
      directMime: null
    },
    thumbnailUrl: pickThumbnail(o),
    liveStatus: live,
    hasDrm: o._has_drm === true
  }
}

/* ───────────────────────────── ffmpeg ───────────────────────────── */

export type TargetFormat = Exclude<AudioFormat, 'original'>

/** File extensions that already are `format` (no transcode needed). */
export function extensionsForFormat(format: TargetFormat): string[] {
  switch (format) {
    case 'm4a':
      return ['m4a', 'm4b']
    case 'ogg':
      return ['ogg', 'oga']
    default:
      return [format]
  }
}

/** ffmpeg encoder arguments and output extension for a target format/quality. */
export function ffmpegCodecArgs(format: TargetFormat, quality: AudioQuality): { args: string[]; ext: string } {
  const best = quality === 'best'
  switch (format) {
    case 'mp3':
      return { args: ['-c:a', 'libmp3lame', ...(best ? ['-q:a', '0'] : ['-b:a', `${quality}k`]), '-id3v2_version', '3'], ext: 'mp3' }
    case 'm4a':
      return { args: ['-c:a', 'aac', '-b:a', best ? '256k' : `${quality}k`, '-movflags', '+faststart'], ext: 'm4a' }
    case 'opus':
      return { args: ['-c:a', 'libopus', '-b:a', best ? '192k' : `${quality}k`], ext: 'opus' }
    case 'ogg':
      return { args: ['-c:a', 'libvorbis', ...(best ? ['-q:a', '6'] : ['-b:a', `${quality}k`])], ext: 'ogg' }
    case 'flac':
      return { args: ['-c:a', 'flac'], ext: 'flac' }
    case 'wav':
      return { args: ['-c:a', 'pcm_s16le'], ext: 'wav' }
  }
}

/** Container for stream-copying an audio codec ("original" extraction), or null → re-encode. */
export function copyContainerForCodec(codec: string | null): string | null {
  switch ((codec ?? '').toLowerCase()) {
    case 'aac':
      return 'm4a'
    case 'opus':
      return 'opus'
    case 'vorbis':
      return 'ogg'
    case 'mp3':
      return 'mp3'
    case 'flac':
      return 'flac'
    default:
      return null
  }
}

/** How to produce `format` from a source with audio codec `sourceCodec` (for "original": copy if possible). */
export function audioOutputPlan(format: AudioFormat, quality: AudioQuality, sourceCodec: string | null): { args: string[]; ext: string } {
  if (format !== 'original') return ffmpegCodecArgs(format, quality)
  const container = copyContainerForCodec(sourceCodec)
  if (container) return { args: ['-c:a', 'copy', ...(container === 'm4a' ? ['-movflags', '+faststart'] : [])], ext: container }
  return ffmpegCodecArgs('m4a', 'best')
}

/** Full ffmpeg command line: first audio stream of `input` → `output`, tags kept, progress on stdout. */
export function buildFfmpegAudioArgs(input: string, output: string, codecArgs: string[]): string[] {
  return [
    '-hide_banner',
    '-nostdin',
    '-y',
    '-i',
    input,
    '-map',
    '0:a:0',
    '-vn',
    '-sn',
    '-dn',
    '-map_metadata',
    '0',
    ...codecArgs,
    '-progress',
    'pipe:1',
    '-nostats',
    output
  ]
}

/** Codec of the first audio stream from `ffmpeg -i` output ("aac", "opus"…), or null. */
export function parseFfmpegAudioCodec(stderr: string): string | null {
  const m = /Stream #\d+:\d+[^\n]*?: Audio: ([A-Za-z0-9_]+)/.exec(stderr ?? '')
  return m ? m[1].toLowerCase() : null
}

/** "Duration: 00:03:21.45" → 201450 ms; N/A → null. */
export function parseFfmpegDuration(stderr: string): number | null {
  const m = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(stderr ?? '')
  if (!m) return null
  const ms = Math.round((Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000)
  return ms > 0 ? ms : null
}

/** A `-progress pipe:1` line → position in ms, or null for other keys / N/A. */
export function parseFfmpegProgressLine(line: string): number | null {
  let m = /^out_time_(?:us|ms)=(\d+)\s*$/.exec(line.trim()) // both are microseconds
  if (m) return Math.round(Number(m[1]) / 1000)
  m = /^out_time=(\d+):(\d{2}):(\d{2}(?:\.\d+)?)\s*$/.exec(line.trim())
  if (m) return Math.round((Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000)
  return null
}

/** Last meaningful lines of ffmpeg's stderr as a short message. */
export function mapFfmpegError(stderr: string, code: number | null): string {
  const text = stderr ?? ''
  if (/matches no streams|does not contain any stream|Output file #0 does not contain any stream/i.test(text)) return 'This file has no audio track.'
  if (/Invalid data found when processing input|could not find codec parameters|moov atom not found/i.test(text)) {
    return 'The file is damaged or not a supported media file.'
  }
  if (/Unknown encoder|Encoder not found/i.test(text)) return 'This ffmpeg build cannot encode to the selected format.'
  if (/No space left on device/i.test(text)) return 'The disk is full.'
  if (/Permission denied/i.test(text)) return 'Permission denied.'
  const tail = text
    .trim()
    .split(/\r?\n/)
    .filter((l) => l.trim() && !/^\s*(Stream|Input|Output|Metadata|Duration|configuration|built with|lib\w+)\b/.test(l))
    .slice(-1)
    .join(' ')
  return tail ? shorten(tail, 160) : `ffmpeg failed (exit code ${code ?? 'unknown'}).`
}

/* ───────────────────────────── Progress formatting ───────────────────────────── */

/** Bytes per second → "1.2 MiB/s" (yt-dlp style), or null. */
export function formatSpeed(bytesPerSec: number): string | null {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return null
  const units = ['B/s', 'KiB/s', 'MiB/s', 'GiB/s']
  let v = bytesPerSec
  let u = 0
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024
    u++
  }
  return `${v >= 100 || u === 0 ? Math.round(v) : v.toFixed(1)} ${units[u]}`
}

/** Seconds → "00:42", "03:07", "1:02:03" (yt-dlp style), or null. */
export function formatEta(seconds: number): string | null {
  if (!Number.isFinite(seconds) || seconds < 0) return null
  const s = Math.round(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const mmss = `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
  return h ? `${h}:${mmss}` : mmss
}
