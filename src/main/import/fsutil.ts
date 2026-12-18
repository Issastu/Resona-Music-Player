/**
 * Filesystem helpers for the importer. All async; nothing here ever overwrites an existing file.
 * No Electron and no relative imports, so tests/import.test.ts can exercise them against a temp dir.
 */
import { constants, createReadStream, createWriteStream, promises as fs, type Dirent } from 'node:fs'
import { join, relative, resolve, isAbsolute } from 'node:path'
import { pipeline } from 'node:stream/promises'

const LARGE_COPY = 64 * 1024 * 1024
const SKIP_DIRS = new Set(['$recycle.bin', 'system volume information', 'node_modules', '.git'])

function errCode(err: unknown): string {
  return typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : ''
}

export async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

/** True if `child` is `parent` itself or somewhere below it (case-insensitive on Windows). */
export function isInside(child: string, parent: string, platform: string = process.platform): boolean {
  const norm = (p: string): string => (platform === 'win32' ? resolve(p).toLowerCase() : resolve(p))
  const rel = relative(norm(parent), norm(child))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/**
 * Copies `src` to `dest`, failing with EEXIST instead of overwriting. Large files are streamed so the
 * copy can be aborted; a partial copy is removed on failure.
 */
export async function copyExclusive(src: string, dest: string, signal?: AbortSignal): Promise<void> {
  const st = await fs.stat(src)
  if (!signal || st.size < LARGE_COPY) {
    await fs.copyFile(src, dest, constants.COPYFILE_EXCL)
    return
  }
  signal.throwIfAborted()
  let created = false
  const out = createWriteStream(dest, { flags: 'wx' })
  out.once('open', () => (created = true))
  try {
    await pipeline(createReadStream(src), out, { signal })
  } catch (err) {
    if (created) await fs.rm(dest, { force: true }).catch(() => undefined)
    throw err
  }
  await fs.utimes(dest, st.atime, st.mtime).catch(() => undefined)
}

export interface PlaceOptions {
  /** true = copy (the source stays), false = move. */
  keepSource: boolean
  signal?: AbortSignal
}

/**
 * Moves or copies `src` into `dir` under the first free name `nameFor(1)`, `nameFor(2)`… and returns the
 * new path. Moves use a hard link + unlink (atomic "rename without overwrite") on the same volume and fall
 * back to an exclusive copy + unlink across volumes or on file systems without hard links.
 */
export async function placeFile(src: string, dir: string, nameFor: (n: number) => string, opts: PlaceOptions): Promise<string> {
  let useLink = !opts.keepSource
  for (let n = 1; n <= 9999; n++) {
    opts.signal?.throwIfAborted()
    const dest = join(dir, nameFor(n))
    if (useLink) {
      let linked = false
      try {
        await fs.link(src, dest)
        linked = true
      } catch (err) {
        if (errCode(err) === 'EEXIST') continue
        if (!(await pathExists(src))) throw err
        useLink = false // other volume, FAT/exFAT, network share… → copy instead
      }
      if (linked) {
        try {
          await fs.unlink(src)
        } catch (err) {
          // Don't leave two names for one file behind.
          await fs.unlink(dest).catch(() => undefined)
          throw errCode(err) === 'EBUSY' || errCode(err) === 'EPERM' ? Object.assign(new Error('The file is in use by another program.'), { code: 'EBUSY' }) : err
        }
        return dest
      }
    }
    try {
      await copyExclusive(src, dest, opts.signal)
    } catch (err) {
      if (errCode(err) === 'EEXIST') continue
      throw err
    }
    if (!opts.keepSource) await fs.unlink(src).catch(() => undefined)
    return dest
  }
  throw new Error('Too many files with the same name already exist in the destination folder.')
}

/** rm -rf that tolerates files still briefly locked by a process that was just killed (Windows). */
export async function removeQuietly(p: string): Promise<void> {
  await fs.rm(p, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 }).catch(() => undefined)
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

async function walkDir(dir: string, isMedia: (p: string) => boolean, out: string[], signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted()
  let entries: Dirent[]
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  entries.sort((a, b) => collator.compare(a.name, b.name))
  const subdirs: string[] = []
  for (const e of entries) {
    if (e.name.startsWith('.')) continue
    if (e.isFile() && isMedia(e.name)) out.push(join(dir, e.name))
    else if (e.isDirectory() && !SKIP_DIRS.has(e.name.toLowerCase())) subdirs.push(join(dir, e.name))
  }
  for (const sub of subdirs) await walkDir(sub, isMedia, out, signal)
}

/**
 * Expands files and folders (recursively, media files only, natural sort order, files of a folder before
 * its subfolders) into a de-duplicated file list. Inputs that are missing or not media are reported.
 */
export async function expandMediaPaths(
  inputs: string[],
  isMedia: (p: string) => boolean,
  signal?: AbortSignal
): Promise<{ files: string[]; skipped: { path: string; reason: string }[] }> {
  const files: string[] = []
  const skipped: { path: string; reason: string }[] = []
  const seen = new Set<string>()
  const add = (p: string): void => {
    const key = process.platform === 'win32' ? p.toLowerCase() : p
    if (seen.has(key)) return
    seen.add(key)
    files.push(p)
  }
  for (const raw of inputs) {
    if (typeof raw !== 'string' || !raw.trim()) continue
    const p = resolve(raw)
    let st: import('node:fs').Stats
    try {
      st = await fs.stat(p)
    } catch {
      skipped.push({ path: p, reason: 'not found' })
      continue
    }
    if (st.isDirectory()) {
      const found: string[] = []
      await walkDir(p, isMedia, found, signal)
      found.forEach(add)
    } else if (st.isFile() && isMedia(p)) {
      add(p)
    } else {
      skipped.push({ path: p, reason: 'not a supported audio or video file' })
    }
  }
  return { files, skipped }
}
