import { t, locale } from '../i18n'

export function formatTime(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) ms = 0
  const total = Math.floor(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}

/** "3 h 24 min", "12 min", "45 s" */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return t('0 min')
  const totalMin = Math.round(ms / 60000)
  if (ms < 60000) return t('{n} s', { n: Math.round(ms / 1000) })
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  if (h === 0) return t('{n} min', { n: m })
  if (h < 100 && m > 0) return t('{h} h {m} min', { h, m })
  return t('{n} h', { n: h })
}

/** Listening time with units: "45 s", "12 min", "3 h 05 min", "128 h". */
export function formatHours(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 min'
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`
  const totalMin = Math.round(ms / 60_000)
  if (totalMin < 60) return `${totalMin} min`
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  if (h >= 100) return `${Math.round(ms / 3_600_000).toLocaleString(locale())} h`
  return m ? `${h} h ${String(m).padStart(2, '0')} min` : `${h} h`
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let v = bytes / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toLocaleString(locale(), { maximumFractionDigits: v < 10 ? 1 : 0 })} ${units[i]}`
}

export function formatDate(ts: number): string {
  return new Date(ts).toLocaleDateString(locale(), { year: 'numeric', month: 'short', day: 'numeric' })
}

export function formatDateTime(ts: number): string {
  return new Date(ts).toLocaleString(locale(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export function formatRelative(ts: number, now = Date.now()): string {
  const diff = now - ts
  const min = Math.round(diff / 60000)
  if (min < 1) return t('just now')
  if (min < 60) return t('{n} min ago', { n: min })
  const h = Math.round(min / 60)
  if (h < 24) return t('{n} h ago', { n: h })
  const d = Math.round(h / 24)
  if (d < 7) return d === 1 ? t('yesterday') : t('{n} days ago', { n: d })
  return formatDate(ts)
}

export function formatDb(db: number, digits = 1): string {
  const v = db.toFixed(digits)
  return db > 0 ? `+${v}` : v.replace('-', '−')
}

export function formatCount(n: number): string {
  return n.toLocaleString(locale())
}

export function plural(n: number, one: string, many: string): string {
  return n === 1 ? t(one, { n }) : t(many, { n: n.toLocaleString(locale()) })
}

export function codecLabel(codec: string | null, container: string | null): string {
  const c = (codec ?? '').toUpperCase()
  if (/FLAC/.test(c)) return 'FLAC'
  if (/MPEG.*LAYER 3|MP3/.test(c)) return 'MP3'
  if (/ALAC/.test(c)) return 'ALAC'
  if (/AAC|MP4A/.test(c)) return 'AAC'
  if (/OPUS/.test(c)) return 'Opus'
  if (/VORBIS/.test(c)) return 'Vorbis'
  if (/PCM|WAV/.test(c)) return 'PCM'
  return c || (container ?? '').toUpperCase() || '—'
}
