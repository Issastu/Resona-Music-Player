import { DEFAULT_PLAYBACK_VOLUME, DYNAMICS_PRESETS, type DynamicsConfig, type DynamicsPresetId } from './audio'
import type { AudioFormat, AudioQuality } from './types'

export type Language = 'en' | 'es' | 'fr' | 'de'
export type ThemeMode = 'dark' | 'light' | 'system'
export type AccentId = 'cyan' | 'blue' | 'violet' | 'green' | 'amber' | 'rose' | 'silver'
export type StartupView = 'last' | 'songs' | 'albums' | 'artists' | 'statistics'

export const ACCENTS: Record<AccentId, { dark: string; light: string; label: string }> = {
  cyan: { dark: '#3AD7EA', light: '#0B8FA6', label: 'Resona cyan' },
  blue: { dark: '#6E9BFF', light: '#2F5FD0', label: 'Blue' },
  violet: { dark: '#A893FF', light: '#6A4FD6', label: 'Violet' },
  green: { dark: '#5BD69A', light: '#1E8A57', label: 'Green' },
  amber: { dark: '#F2B65A', light: '#A86A0C', label: 'Amber' },
  rose: { dark: '#F2849F', light: '#C2405F', label: 'Rose' },
  silver: { dark: '#D4D6DB', light: '#4A4D55', label: 'Silver' }
}

export interface EqSettings {
  enabled: boolean
  presetId: string
  bands: number[]
  preampDb: number
  autoPreamp: boolean
}

export interface Settings {
  general: {
    language: Language
    restoreSession: boolean
    autoplayOnStartup: boolean
    openAtLogin: boolean
    closeToTray: boolean
    startupView: StartupView
    musicFolder: string
    notifications: boolean
    globalShortcuts: boolean
  }
  playback: {
    defaultVolume: number
    rememberPosition: boolean
    playbackRate: number
    preservePitch: boolean
    crossfade: boolean
    crossfadeSeconds: number
    gapless: boolean
    fadeOnPause: boolean
  }
  audio: {
    outputDeviceId: string
    sampleRate: 'auto' | '44100' | '48000' | '96000'
    oversampling: 2 | 4
    preset: DynamicsPresetId
    custom: DynamicsConfig
    useReplayGainTags: boolean
    eq: EqSettings
  }
  interface: {
    theme: ThemeMode
    accent: AccentId
    compact: boolean
    artworkInLists: boolean
    nowPlayingArtwork: 'large' | 'small'
    animations: 'full' | 'reduced' | 'off'
    visualizer: boolean
    miniAlwaysOnTop: boolean
  }
  library: {
    autoScan: boolean
    scanOnStartup: boolean
    importMode: 'reference' | 'copy' | 'move'
    writeTagsToFiles: boolean
    fetchArtworkOnline: boolean
    analyzeLoudness: boolean
    ffmpegPath: string
    ytdlpPath: string
    downloadFormat: AudioFormat
    downloadQuality: AudioQuality
  }
  privacy: {
    recordHistory: boolean
    onlineLyrics: boolean
    purgeDeletedAfterDays: number
  }
}

export function defaultSettings(musicFolder: string): Settings {
  return {
    general: {
      language: 'en',
      restoreSession: true,
      autoplayOnStartup: false,
      openAtLogin: false,
      closeToTray: false,
      startupView: 'last',
      musicFolder,
      notifications: true,
      globalShortcuts: true
    },
    playback: {
      defaultVolume: DEFAULT_PLAYBACK_VOLUME,
      rememberPosition: true,
      playbackRate: 1,
      preservePitch: true,
      crossfade: false,
      crossfadeSeconds: 6,
      gapless: true,
      fadeOnPause: true
    },
    audio: {
      outputDeviceId: 'default',
      sampleRate: 'auto',
      oversampling: 4,
      preset: 'medium',
      custom: structuredClone(DYNAMICS_PRESETS.medium),
      useReplayGainTags: true,
      eq: { enabled: false, presetId: 'flat', bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], preampDb: 0, autoPreamp: true }
    },
    interface: {
      theme: 'dark',
      accent: 'cyan',
      compact: false,
      artworkInLists: true,
      nowPlayingArtwork: 'large',
      animations: 'full',
      visualizer: true,
      miniAlwaysOnTop: true
    },
    library: {
      autoScan: true,
      scanOnStartup: true,
      importMode: 'reference',
      writeTagsToFiles: false,
      fetchArtworkOnline: false,
      analyzeLoudness: true,
      ffmpegPath: '',
      ytdlpPath: '',
      downloadFormat: 'm4a',
      downloadQuality: 'best'
    },
    privacy: {
      recordHistory: true,
      onlineLyrics: false,
      purgeDeletedAfterDays: 30
    }
  }
}

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends Array<unknown> ? T[K] : T[K] extends object ? DeepPartial<T[K]> : T[K]
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * Merge `patch` into `base`, keeping only keys that exist in `base` and whose value types match.
 * Used both for applying updates and for upgrading stored settings with new defaults.
 */
export function mergeSettings<T>(base: T, patch: unknown): T {
  if (!isPlainObject(base) || !isPlainObject(patch)) return base
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) }
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in out)) continue
    const current = out[key]
    if (isPlainObject(current)) {
      out[key] = mergeSettings(current, value)
    } else if (Array.isArray(current)) {
      if (Array.isArray(value) && value.every((x) => typeof x === typeof current[0])) out[key] = [...value]
    } else if (value === null || typeof value === typeof current) {
      if (value !== null || current === null) out[key] = value
    }
  }
  return out as T
}
