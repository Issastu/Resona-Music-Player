import type { SmartField, SmartOperator, SmartRule, SmartRules, SortSpec, Track } from './types'

const DAY = 86400000

type FieldKind = 'text' | 'number' | 'bool'

export const SMART_FIELDS: Record<SmartField, { label: string; kind: FieldKind; unit?: string }> = {
  title: { label: 'Title', kind: 'text' },
  artist: { label: 'Artist', kind: 'text' },
  album: { label: 'Album', kind: 'text' },
  albumArtist: { label: 'Album artist', kind: 'text' },
  genre: { label: 'Genre', kind: 'text' },
  codec: { label: 'Format', kind: 'text' },
  year: { label: 'Year', kind: 'number' },
  durationSec: { label: 'Duration', kind: 'number', unit: 'seconds' },
  playCount: { label: 'Play count', kind: 'number' },
  listenedMin: { label: 'Time listened', kind: 'number', unit: 'minutes' },
  addedDaysAgo: { label: 'Added', kind: 'number', unit: 'days ago' },
  lastPlayedDaysAgo: { label: 'Last played', kind: 'number', unit: 'days ago' },
  neverPlayed: { label: 'Never played', kind: 'bool' },
  favorite: { label: 'Favorite', kind: 'bool' },
  lossless: { label: 'Lossless', kind: 'bool' },
  isVideo: { label: 'Music video', kind: 'bool' }
}

export const OPERATORS_BY_KIND: Record<FieldKind, SmartOperator[]> = {
  text: ['contains', 'notContains', 'is', 'isNot', 'startsWith'],
  number: ['gt', 'lt', 'is', 'between'],
  bool: ['isTrue', 'isFalse']
}

export const OPERATOR_LABELS: Record<SmartOperator, string> = {
  contains: 'contains',
  notContains: 'does not contain',
  is: 'is',
  isNot: 'is not',
  startsWith: 'starts with',
  gt: 'is greater than',
  lt: 'is less than',
  between: 'is between',
  isTrue: 'is true',
  isFalse: 'is false'
}

function fieldValue(t: Track, field: SmartField, now: number): string | number | boolean | null {
  switch (field) {
    case 'title':
      return t.title
    case 'artist':
      return t.artist
    case 'album':
      return t.album
    case 'albumArtist':
      return t.albumArtist || t.artist
    case 'genre':
      return t.genre
    case 'codec':
      return t.codec ?? ''
    case 'year':
      return t.year
    case 'durationSec':
      return t.durationMs / 1000
    case 'playCount':
      return t.playCount
    case 'listenedMin':
      return t.listenedMs / 60000
    case 'addedDaysAgo':
      return (now - t.addedAt) / DAY
    case 'lastPlayedDaysAgo':
      return t.lastPlayedAt === null ? null : (now - t.lastPlayedAt) / DAY
    case 'neverPlayed':
      return t.playCount === 0 && t.lastPlayedAt === null
    case 'favorite':
      return t.favorite
    case 'lossless':
      return t.lossless
    case 'isVideo':
      return t.isVideo
  }
}

export function matchRule(t: Track, rule: SmartRule, now: number): boolean {
  const v = fieldValue(t, rule.field, now)
  const kind = SMART_FIELDS[rule.field]?.kind
  if (!kind) return false
  if (kind === 'bool') return rule.op === 'isTrue' ? v === true : v === false
  if (kind === 'text') {
    const a = String(v ?? '').toLowerCase()
    const b = String(rule.value ?? '').toLowerCase().trim()
    switch (rule.op) {
      case 'contains':
        return a.includes(b)
      case 'notContains':
        return !a.includes(b)
      case 'is':
        return a === b
      case 'isNot':
        return a !== b
      case 'startsWith':
        return a.startsWith(b)
      default:
        return false
    }
  }
  if (v === null || typeof v !== 'number' || !Number.isFinite(v)) return false
  const x = Number(rule.value)
  if (!Number.isFinite(x)) return false
  switch (rule.op) {
    case 'gt':
      return v > x
    case 'lt':
      return v < x
    case 'is':
      return Math.round(v) === Math.round(x)
    case 'between': {
      const y = Number(rule.value2)
      if (!Number.isFinite(y)) return false
      return v >= Math.min(x, y) && v <= Math.max(x, y)
    }
    default:
      return false
  }
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

function compareBy(spec: SortSpec): ((a: Track, b: Track) => number) | null {
  const dir = spec.dir === 'desc' ? -1 : 1
  const str = (f: (t: Track) => string) => (a: Track, b: Track) => {
    const x = f(a)
    const y = f(b)
    if (!x && y) return 1 // empty values always last
    if (x && !y) return -1
    return collator.compare(x, y) * dir
  }
  const num = (f: (t: Track) => number | null) => (a: Track, b: Track) => {
    const x = f(a)
    const y = f(b)
    if (x === null && y !== null) return 1
    if (x !== null && y === null) return -1
    return ((x ?? 0) - (y ?? 0)) * dir
  }
  switch (spec.field) {
    case 'title':
      return str((t) => t.title)
    case 'artist':
      return (a, b) =>
        str((t) => t.artist)(a, b) ||
        collator.compare(a.album, b.album) ||
        (a.discNo ?? 0) - (b.discNo ?? 0) ||
        (a.trackNo ?? 0) - (b.trackNo ?? 0)
    case 'album':
      return (a, b) => str((t) => t.album)(a, b) || (a.discNo ?? 0) - (b.discNo ?? 0) || (a.trackNo ?? 0) - (b.trackNo ?? 0)
    case 'genre':
      return str((t) => t.genre)
    case 'year':
      return num((t) => t.year)
    case 'duration':
      return num((t) => t.durationMs)
    case 'addedAt':
      return num((t) => t.addedAt)
    case 'playCount':
      return num((t) => t.playCount)
    case 'lastPlayedAt':
      return num((t) => t.lastPlayedAt)
    case 'listenedMs':
      return num((t) => t.listenedMs)
    default:
      return null
  }
}

export function sortTracks<T extends Track>(tracks: T[], spec: SortSpec): T[] {
  if (spec.field === 'manual') return tracks
  if (spec.field === 'random') {
    const out = [...tracks]
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[out[i], out[j]] = [out[j], out[i]]
    }
    return out
  }
  const cmp = compareBy(spec)
  return cmp ? [...tracks].sort(cmp) : tracks
}

export function evaluateSmart(tracks: Track[], rules: SmartRules, now = Date.now()): Track[] {
  const active = tracks.filter((t) => t.deletedAt === null && !t.missing)
  const valid = rules.rules.filter((r) => SMART_FIELDS[r.field])
  const matched =
    valid.length === 0
      ? active
      : active.filter((t) =>
          rules.match === 'any' ? valid.some((r) => matchRule(t, r, now)) : valid.every((r) => matchRule(t, r, now))
        )
  const sorted = sortTracks(matched, rules.sort)
  return rules.limit && rules.limit > 0 ? sorted.slice(0, rules.limit) : sorted
}

export interface SmartTemplate {
  id: string
  name: string
  description: string
  rules: SmartRules
}

export const SMART_TEMPLATES: SmartTemplate[] = [
  {
    id: 'recently-added',
    name: 'Recently added',
    description: 'Tracks added in the last 30 days.',
    rules: { match: 'all', rules: [{ field: 'addedDaysAgo', op: 'lt', value: 30 }], limit: null, sort: { field: 'addedAt', dir: 'desc' } }
  },
  {
    id: 'most-played',
    name: 'Most played',
    description: 'Your 50 most played tracks.',
    rules: { match: 'all', rules: [{ field: 'playCount', op: 'gt', value: 0 }], limit: 50, sort: { field: 'playCount', dir: 'desc' } }
  },
  {
    id: 'never-played',
    name: 'Never played',
    description: 'Tracks you have not listened to yet.',
    rules: { match: 'all', rules: [{ field: 'neverPlayed', op: 'isTrue' }], limit: null, sort: { field: 'addedAt', dir: 'desc' } }
  },
  {
    id: 'most-listened',
    name: 'Most listened to',
    description: 'The 50 tracks with the most listening time.',
    rules: { match: 'all', rules: [{ field: 'listenedMin', op: 'gt', value: 0 }], limit: 50, sort: { field: 'listenedMs', dir: 'desc' } }
  },
  {
    id: 'recently-played',
    name: 'Recently played',
    description: 'The last 50 tracks you played.',
    rules: { match: 'all', rules: [{ field: 'neverPlayed', op: 'isFalse' }], limit: 50, sort: { field: 'lastPlayedAt', dir: 'desc' } }
  },
  {
    id: 'favorites',
    name: 'Favorites',
    description: 'Every track you marked as a favorite.',
    rules: { match: 'all', rules: [{ field: 'favorite', op: 'isTrue' }], limit: null, sort: { field: 'artist', dir: 'asc' } }
  },
  {
    id: 'short-songs',
    name: 'Short songs',
    description: 'Tracks under three minutes.',
    rules: { match: 'all', rules: [{ field: 'durationSec', op: 'between', value: 1, value2: 180 }], limit: null, sort: { field: 'duration', dir: 'asc' } }
  },
  {
    id: 'long-songs',
    name: 'Long songs',
    description: 'Tracks over six minutes.',
    rules: { match: 'all', rules: [{ field: 'durationSec', op: 'gt', value: 360 }], limit: null, sort: { field: 'duration', dir: 'desc' } }
  }
]
