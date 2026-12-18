import { app } from 'electron'
import { defaultSettings, mergeSettings, type DeepPartial, type Settings } from '@shared/settings'
import { db } from './db/database'
import { paths } from './paths'
import { broadcast, handle } from './ipc'

let current: Settings | null = null
const listeners = new Set<(next: Settings, prev: Settings) => void>()

function load(): Settings {
  const defaults = defaultSettings(paths().defaultMusicFolder)
  const row = db().get<{ value: string }>("SELECT value FROM app_state WHERE key = 'settings'")
  if (!row) return defaults
  try {
    return mergeSettings(defaults, JSON.parse(row.value))
  } catch {
    return defaults
  }
}

export function settings(): Settings {
  if (!current) current = load()
  return current
}

export function updateSettings(patch: DeepPartial<Settings>): Settings {
  const prev = settings()
  const next = mergeSettings(prev, patch)
  sanitize(next)
  current = next
  db().run(
    "INSERT INTO app_state(key, value) VALUES('settings', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    JSON.stringify(next)
  )
  for (const fn of listeners) {
    try {
      fn(next, prev)
    } catch (err) {
      console.error('[settings] listener failed', err)
    }
  }
  broadcast('settings.changed', next)
  return next
}

export function onSettingsChanged(fn: (next: Settings, prev: Settings) => void): void {
  listeners.add(fn)
}

function clampNum(v: number, lo: number, hi: number, fallback: number): number {
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback
}

/** Keep every numeric setting inside a safe range, whatever the renderer sends. */
function sanitize(s: Settings): void {
  s.playback.defaultVolume = clampNum(s.playback.defaultVolume, 0, 1, 0.7)
  s.playback.playbackRate = clampNum(s.playback.playbackRate, 0.5, 2, 1)
  s.playback.crossfadeSeconds = clampNum(s.playback.crossfadeSeconds, 1, 12, 6)
  const c = s.audio.custom
  c.targetLufs = clampNum(c.targetLufs, -30, -6, -14)
  c.maxBoostDb = clampNum(c.maxBoostDb, 0, 18, 9)
  c.limiterAllowanceDb = clampNum(c.limiterAllowanceDb, 0, 12, 4)
  c.compressor.thresholdDb = clampNum(c.compressor.thresholdDb, -24, 18, 2)
  c.compressor.ratio = clampNum(c.compressor.ratio, 1, 20, 2.5)
  c.compressor.kneeDb = clampNum(c.compressor.kneeDb, 0, 24, 8)
  c.compressor.attackMs = clampNum(c.compressor.attackMs, 0.5, 200, 12)
  c.compressor.releaseMs = clampNum(c.compressor.releaseMs, 20, 2000, 250)
  c.compressor.makeupDb = clampNum(c.compressor.makeupDb, -6, 12, 0)
  c.limiter.ceilingDbtp = clampNum(c.limiter.ceilingDbtp, -6, 0, -1)
  c.limiter.releaseMs = clampNum(c.limiter.releaseMs, 10, 1000, 100)
  const eq = s.audio.eq
  eq.bands = Array.from({ length: 10 }, (_, i) => clampNum(eq.bands[i] ?? 0, -12, 12, 0))
  eq.preampDb = clampNum(eq.preampDb, -24, 12, 0)
  if (![2, 4].includes(s.audio.oversampling)) s.audio.oversampling = 4
  s.privacy.purgeDeletedAfterDays = clampNum(Math.round(s.privacy.purgeDeletedAfterDays), 1, 365, 30)
  if (!s.general.musicFolder) s.general.musicFolder = paths().defaultMusicFolder
}

export function registerSettingsIpc(): void {
  handle('settings.get', () => settings())
  handle('settings.update', (patch) => {
    const next = updateSettings(patch)
    if (patch.general?.openAtLogin !== undefined && app.isPackaged) {
      app.setLoginItemSettings({ openAtLogin: next.general.openAtLogin })
    }
    return next
  })
}

export function getAppState<T>(key: string): T | null {
  const row = db().get<{ value: string }>('SELECT value FROM app_state WHERE key = ?', key)
  if (!row) return null
  try {
    return JSON.parse(row.value) as T
  } catch {
    return null
  }
}

export function setAppState(key: string, value: unknown): void {
  db().run(
    'INSERT INTO app_state(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    key,
    JSON.stringify(value)
  )
}
