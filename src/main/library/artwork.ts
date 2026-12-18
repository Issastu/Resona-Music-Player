import { nativeImage, net } from 'electron'
import { createHash } from 'node:crypto'
import { existsSync, promises as fs } from 'node:fs'
import { dirname, join } from 'node:path'
import { paths } from '../paths'

export type ArtSize = 'sm' | 'lg'
const SIZES: Record<ArtSize, number> = { sm: 256, lg: 1000 }

export function artworkFile(id: string, size: ArtSize): string {
  return join(paths().artwork, `${id}-${size}.jpg`)
}

export function artworkExists(id: string): boolean {
  return existsSync(artworkFile(id, 'sm')) && existsSync(artworkFile(id, 'lg'))
}

/**
 * Stores an image in the artwork cache (content-addressed) as a 256 px thumbnail and a ≤1000 px version.
 * Returns the artwork id, or null if the image cannot be decoded.
 */
export async function storeArtwork(data: Uint8Array): Promise<string | null> {
  const id = createHash('sha1').update(data).digest('hex').slice(0, 20)
  if (artworkExists(id)) return id
  const image = nativeImage.createFromBuffer(Buffer.from(data))
  if (image.isEmpty()) return null
  const { width, height } = image.getSize()
  if (width < 16 || height < 16) return null
  for (const size of Object.keys(SIZES) as ArtSize[]) {
    const max = SIZES[size]
    const scaled =
      Math.max(width, height) > max
        ? image.resize(width >= height ? { width: max, quality: 'best' } : { height: max, quality: 'best' })
        : image
    await fs.writeFile(artworkFile(id, size), scaled.toJPEG(size === 'sm' ? 86 : 90))
  }
  return id
}

export async function storeArtworkFromFile(file: string): Promise<string | null> {
  const data = await fs.readFile(file)
  return storeArtwork(data)
}

const FOLDER_IMAGES = ['cover', 'folder', 'front', 'album', 'albumart', 'albumartsmall']
const folderCache = new Map<string, string | null>()

/** Looks for cover.jpg / folder.jpg / front.png… next to the audio file. */
export async function findFolderArtwork(audioPath: string): Promise<string | null> {
  const dir = dirname(audioPath)
  if (folderCache.has(dir)) return folderCache.get(dir) ?? null
  let found: string | null = null
  try {
    const entries = await fs.readdir(dir)
    const lower = new Map(entries.map((e) => [e.toLowerCase(), e]))
    outer: for (const name of FOLDER_IMAGES) {
      for (const ext of ['jpg', 'jpeg', 'png', 'webp']) {
        const hit = lower.get(`${name}.${ext}`)
        if (hit) {
          found = join(dir, hit)
          break outer
        }
      }
    }
  } catch {
    found = null
  }
  folderCache.set(dir, found)
  if (folderCache.size > 5000) folderCache.clear()
  return found
}

export function clearFolderArtworkCache(): void {
  folderCache.clear()
}

/* ───────────── Online lookup: MusicBrainz release search → Cover Art Archive (both free & open). ───────────── */

const USER_AGENT = 'Resona/1.0.0 (desktop music player)'
let lastMusicBrainzCall = 0

async function musicBrainzThrottle(): Promise<void> {
  // MusicBrainz asks clients to stay at or below one request per second.
  const wait = lastMusicBrainzCall + 1100 - Date.now()
  if (wait > 0) await new Promise((r) => setTimeout(r, wait))
  lastMusicBrainzCall = Date.now()
}

function luceneEscape(s: string): string {
  return s.replace(/([+\-&|!(){}[\]^"~*?:\\/])/g, '\\$1')
}

export async function fetchCoverArt(artist: string, album: string): Promise<Uint8Array | null> {
  if (!artist.trim() || !album.trim()) return null
  await musicBrainzThrottle()
  const query = `release:"${luceneEscape(album)}" AND artist:"${luceneEscape(artist)}"`
  const url = `https://musicbrainz.org/ws/2/release/?query=${encodeURIComponent(query)}&fmt=json&limit=5`
  const res = await net.fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } })
  if (!res.ok) return null
  const body = (await res.json()) as { releases?: { id: string; score?: number }[] }
  const candidates = (body.releases ?? []).filter((r) => (r.score ?? 0) >= 85).slice(0, 3)
  for (const release of candidates) {
    const art = await net.fetch(`https://coverartarchive.org/release/${release.id}/front-500`, {
      headers: { 'User-Agent': USER_AGENT }
    })
    if (art.ok) {
      const buf = new Uint8Array(await art.arrayBuffer())
      if (buf.length > 1024) return buf
    }
  }
  return null
}

export async function artworkCacheUsage(): Promise<{ bytes: number; files: number }> {
  let bytes = 0
  let files = 0
  try {
    for (const name of await fs.readdir(paths().artwork)) {
      const st = await fs.stat(join(paths().artwork, name))
      bytes += st.size
      files++
    }
  } catch {
    /* empty */
  }
  return { bytes, files }
}

/** Removes cached artwork files that no track references any more. */
export async function pruneArtwork(referenced: Set<string>): Promise<number> {
  let removed = 0
  for (const name of await fs.readdir(paths().artwork)) {
    const id = name.replace(/-(sm|lg)\.jpg$/, '')
    if (!referenced.has(id)) {
      await fs.rm(join(paths().artwork, name), { force: true })
      removed++
    }
  }
  return removed
}
