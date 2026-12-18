import { parseFile, updateFile, type IAudioMetadata } from 'music-metadata/node'
import { createReadStream, promises as fs } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileNameWithoutExtension, isVideoExtension } from '@shared/formats'
import type { MetadataPatch } from '@shared/types'

export interface ParsedMedia {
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
  picture: { data: Uint8Array; format: string } | null
  lyrics: { text: string; synced: boolean } | null
  replayGain: { gainDb: number; peak: number | null } | null
}

const clean = (s: string | undefined | null): string => (s ?? '').replace(/\u0000/g, '').trim()
const intOrNull = (n: unknown): number | null =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n) : null

function formatTimestamp(ms: number): string {
  const total = Math.max(0, Math.round(ms / 10))
  const cs = total % 100
  const s = Math.floor(total / 100) % 60
  const m = Math.floor(total / 6000)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`
}

function extractLyrics(meta: IAudioMetadata): ParsedMedia['lyrics'] {
  const tags = meta.common.lyrics
  if (!tags || tags.length === 0) return null
  const synced = tags.find((t) => t.syncText && t.syncText.length > 0)
  if (synced) {
    const lines = synced.syncText
      .filter((l) => typeof l.timestamp === 'number')
      .map((l) => `[${formatTimestamp(l.timestamp as number)}]${clean(l.text)}`)
    if (lines.length) return { text: lines.join('\n'), synced: true }
  }
  const plain = tags.find((t) => clean(t.text).length > 0)
  if (plain) {
    const text = clean(plain.text)
    // Some taggers store LRC text inside the unsynchronised frame.
    return { text, synced: /^\s*\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?]/m.test(text) }
  }
  return null
}

function pickPicture(meta: IAudioMetadata): ParsedMedia['picture'] {
  const pics = meta.common.picture
  if (!pics || pics.length === 0) return null
  const front = pics.find((p) => /front/i.test(p.type ?? '')) ?? pics[0]
  if (!front?.data || front.data.length < 64) return null
  return { data: front.data, format: front.format ?? 'image/jpeg' }
}

export async function readMedia(filePath: string): Promise<ParsedMedia> {
  let meta = await parseFile(filePath, { duration: false, skipPostHeaders: true })
  // Some containers (Ogg/Opus, raw AAC, VBR MP3 without a header) only reveal their length on a full scan.
  if (!meta.format.duration || !Number.isFinite(meta.format.duration)) {
    meta = await parseFile(filePath, { duration: true, skipPostHeaders: true }).catch(() => meta)
  }
  const c = meta.common
  const f = meta.format
  const container = f.container ? String(f.container) : null
  const extVideo = isVideoExtension(filePath)
  const isVideo = typeof f.hasVideo === 'boolean' ? f.hasVideo && extVideo : extVideo && !/m4a|m4b/i.test(filePath)

  let replayGain: ParsedMedia['replayGain'] = null
  const rgGain = c.replayGainTrackGain
  if (rgGain && typeof rgGain.dB === 'number' && Number.isFinite(rgGain.dB)) {
    const peak = c.replayGainTrackPeak && typeof c.replayGainTrackPeak.ratio === 'number' ? c.replayGainTrackPeak.ratio : null
    replayGain = { gainDb: rgGain.dB, peak }
  }

  return {
    title: clean(c.title) || fileNameWithoutExtension(filePath),
    artist: clean(c.artist) || clean(c.artists?.join(', ')),
    album: clean(c.album),
    albumArtist: clean(c.albumArtist),
    genre: clean(c.genres?.[0]),
    year: intOrNull(c.year),
    trackNo: intOrNull(c.trackNumber),
    discNo: intOrNull(c.discNumber),
    durationMs: f.duration && Number.isFinite(f.duration) ? Math.round(f.duration * 1000) : 0,
    codec: f.codec ? String(f.codec) : null,
    container,
    sampleRate: intOrNull(f.sampleRate),
    bitDepth: intOrNull(f.bitsPerSample),
    bitrate: intOrNull(f.bitrate),
    channels: intOrNull(f.numberOfChannels),
    lossless: Boolean(f.lossless),
    isVideo,
    picture: pickPicture(meta),
    lyrics: extractLyrics(meta),
    replayGain
  }
}

/** Fallback when a file cannot be parsed: keep it playable with a filename-based title. */
export function fallbackMedia(filePath: string): ParsedMedia {
  return {
    title: fileNameWithoutExtension(filePath),
    artist: '',
    album: '',
    albumArtist: '',
    genre: '',
    year: null,
    trackNo: null,
    discNo: null,
    durationMs: 0,
    codec: null,
    container: null,
    sampleRate: null,
    bitDepth: null,
    bitrate: null,
    channels: null,
    lossless: false,
    isVideo: isVideoExtension(filePath),
    picture: null,
    lyrics: null,
    replayGain: null
  }
}

/**
 * Cheap content fingerprint for identical-file detection: size + first and last 64 KiB.
 */
export async function quickHash(filePath: string, size: number): Promise<string> {
  const hash = createHash('sha1')
  hash.update(String(size))
  const chunk = 64 * 1024
  const ranges: [number, number][] = size <= chunk * 2 ? [[0, Math.max(0, size - 1)]] : [[0, chunk - 1], [size - chunk, size - 1]]
  for (const [start, end] of ranges) {
    if (end < start) continue
    await new Promise<void>((resolve, reject) => {
      const s = createReadStream(filePath, { start, end })
      s.on('data', (d) => hash.update(d))
      s.on('end', () => resolve())
      s.on('error', reject)
    })
  }
  return hash.digest('hex').slice(0, 24)
}

/** Writes edited tags into the file itself (formats music-metadata can write: MP3, FLAC, MP4/M4A, OGG/Opus, WAV…). */
export async function writeTags(filePath: string, patch: MetadataPatch): Promise<void> {
  const tagPatch: Record<string, unknown> = {}
  if (patch.title !== undefined) tagPatch.title = patch.title || null
  if (patch.artist !== undefined) tagPatch.artist = patch.artist || null
  if (patch.album !== undefined) tagPatch.album = patch.album || null
  if (patch.albumArtist !== undefined) tagPatch.albumArtist = patch.albumArtist || null
  if (patch.genre !== undefined) tagPatch.genres = patch.genre ? [patch.genre] : null
  if (patch.year !== undefined) tagPatch.date = patch.year ? String(patch.year) : null
  if (patch.trackNo !== undefined) tagPatch.track = patch.trackNo ? { no: patch.trackNo } : null
  if (patch.discNo !== undefined) tagPatch.disk = patch.discNo ? { no: patch.discNo } : null
  const before = await fs.stat(filePath)
  await updateFile(filePath, tagPatch as Parameters<typeof updateFile>[1])
  // Keep the original modification time so the scanner doesn't treat the edit as an external change.
  await fs.utimes(filePath, before.atime, before.mtime).catch(() => undefined)
}
