/**
 * Audio maths shared by the renderer (playback engine) and main process (analysis).
 *
 * Volume model — three layers that RESOLVE (never multiply):
 *   1. playlist-specific track volume (when the track was started from that playlist)
 *   2. the track's own global volume
 *   3. the default playback volume (70% unless the user changes it)
 * The first layer that is configured wins. Loudness normalisation is a separate,
 * signal-level correction (dB) applied before the user's volume.
 */
import type { Loudness, ReplayGainTag, VolumeSource } from './types'

export const DEFAULT_PLAYBACK_VOLUME = 0.7

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

export function resolveVolume(opts: {
  playlistVolume: number | null | undefined
  trackVolume: number | null | undefined
  defaultVolume: number
}): { volume: number; source: VolumeSource } {
  if (opts.playlistVolume != null && Number.isFinite(opts.playlistVolume)) {
    return { volume: clamp(opts.playlistVolume, 0, 1), source: 'playlist' }
  }
  if (opts.trackVolume != null && Number.isFinite(opts.trackVolume)) {
    return { volume: clamp(opts.trackVolume, 0, 1), source: 'track' }
  }
  const d = Number.isFinite(opts.defaultVolume) ? opts.defaultVolume : DEFAULT_PLAYBACK_VOLUME
  return { volume: clamp(d, 0, 1), source: 'default' }
}

/**
 * Perceptual volume taper: amplitude = v². 100% = 0 dB, 70% ≈ −6.2 dB, 50% ≈ −12 dB, 25% ≈ −24 dB.
 */
export function volumeToGain(v: number): number {
  const c = clamp(v, 0, 1)
  return c * c
}

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20)
}

export function gainToDb(g: number): number {
  return 20 * Math.log10(Math.max(g, 1e-9))
}

export function formatPercent(v: number): string {
  return `${Math.round(clamp(v, 0, 1) * 100)}%`
}

/* ───────────────────────────── Dynamics / normalisation ───────────────────────────── */

export type DynamicsPresetId = 'off' | 'low' | 'medium' | 'high' | 'custom'

export interface CompressorConfig {
  enabled: boolean
  /** Threshold relative to the loudness target (dB). Negative = below the target. */
  thresholdDb: number
  ratio: number
  kneeDb: number
  attackMs: number
  releaseMs: number
  makeupDb: number
}

export interface LimiterConfig {
  enabled: boolean
  /** True-peak ceiling in dBTP. */
  ceilingDbtp: number
  releaseMs: number
}

export interface DynamicsConfig {
  normalize: boolean
  /** Integrated loudness target, LUFS. */
  targetLufs: number
  /** Largest positive gain normalisation may apply to quiet tracks, dB. */
  maxBoostDb: number
  /**
   * How far a track's predicted true peak may exceed the ceiling after normalisation
   * (the limiter catches it). Keeps boosts of very dynamic material from forcing heavy limiting.
   */
  limiterAllowanceDb: number
  compressor: CompressorConfig
  limiter: LimiterConfig
}

export const DYNAMICS_PRESETS: Record<Exclude<DynamicsPresetId, 'custom'>, DynamicsConfig> = {
  off: {
    normalize: false,
    targetLufs: -14,
    maxBoostDb: 0,
    limiterAllowanceDb: 0,
    compressor: { enabled: false, thresholdDb: 2, ratio: 2.5, kneeDb: 8, attackMs: 12, releaseMs: 250, makeupDb: 0 },
    // Off still keeps a transparent clip guard on the output.
    limiter: { enabled: true, ceilingDbtp: -0.5, releaseMs: 80 }
  },
  low: {
    normalize: true,
    targetLufs: -16,
    maxBoostDb: 6,
    limiterAllowanceDb: 1.5,
    compressor: { enabled: true, thresholdDb: 6, ratio: 1.5, kneeDb: 8, attackMs: 30, releaseMs: 400, makeupDb: 0 },
    limiter: { enabled: true, ceilingDbtp: -1, releaseMs: 150 }
  },
  medium: {
    normalize: true,
    targetLufs: -14,
    maxBoostDb: 9,
    limiterAllowanceDb: 4,
    compressor: { enabled: true, thresholdDb: 2, ratio: 2.5, kneeDb: 8, attackMs: 12, releaseMs: 250, makeupDb: 1 },
    limiter: { enabled: true, ceilingDbtp: -1, releaseMs: 100 }
  },
  high: {
    normalize: true,
    targetLufs: -13,
    maxBoostDb: 12,
    limiterAllowanceDb: 8,
    compressor: { enabled: true, thresholdDb: -2, ratio: 4, kneeDb: 6, attackMs: 6, releaseMs: 160, makeupDb: 2.5 },
    limiter: { enabled: true, ceilingDbtp: -1, releaseMs: 80 }
  }
}

export function effectiveDynamics(preset: DynamicsPresetId, custom: DynamicsConfig): DynamicsConfig {
  return preset === 'custom' ? custom : DYNAMICS_PRESETS[preset]
}

/** Assumed loudness of a track that has not been analysed yet (a typical modern master). Only ever attenuates. */
export const UNANALYSED_ASSUMED_LUFS = -9

export interface NormalizationDecision {
  gainDb: number
  source: 'off' | 'analysis' | 'replaygain' | 'estimate'
  /** Integrated loudness used for the decision (LUFS), when known. */
  measuredLufs: number | null
}

/**
 * ReplayGain-style track gain from an EBU R128 measurement (or RG tags as a fallback).
 */
export function normalizationGain(
  loudness: Loudness | null,
  replayGain: ReplayGainTag | null,
  cfg: DynamicsConfig,
  useReplayGainTags: boolean
): NormalizationDecision {
  if (!cfg.normalize) return { gainDb: 0, source: 'off', measuredLufs: loudness?.integrated ?? null }

  let integrated: number | null = null
  let peakDb: number | null = null
  let source: NormalizationDecision['source'] = 'estimate'

  if (loudness && Number.isFinite(loudness.integrated) && loudness.integrated > -70) {
    integrated = loudness.integrated
    peakDb = Number.isFinite(loudness.truePeak) ? loudness.truePeak : null
    source = 'analysis'
  } else if (replayGain && useReplayGainTags && Number.isFinite(replayGain.gainDb)) {
    integrated = -18 - replayGain.gainDb
    peakDb = replayGain.peak && replayGain.peak > 0 ? gainToDb(replayGain.peak) : null
    source = 'replaygain'
  }

  if (integrated === null) {
    return { gainDb: Math.min(0, cfg.targetLufs - UNANALYSED_ASSUMED_LUFS), source: 'estimate', measuredLufs: null }
  }

  let gain = cfg.targetLufs - integrated
  gain = Math.min(gain, cfg.maxBoostDb)
  if (peakDb !== null) {
    const allowance = cfg.limiter.enabled ? cfg.limiterAllowanceDb : 0
    const maxByPeak = cfg.limiter.ceilingDbtp + allowance - peakDb
    gain = Math.min(gain, maxByPeak)
  }
  gain = clamp(gain, -30, cfg.maxBoostDb)
  return { gainDb: Math.round(gain * 100) / 100, source, measuredLufs: integrated }
}

/* ───────────────────────────── Equaliser ───────────────────────────── */

export const EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const

export interface EqPreset {
  id: string
  name: string
  bands: number[]
}

export const EQ_PRESETS: EqPreset[] = [
  { id: 'flat', name: 'Flat', bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: 'bass-boost', name: 'Bass boost', bands: [5, 4.5, 3.5, 2, 0.5, 0, 0, 0, 0, 0] },
  { id: 'bass-reduce', name: 'Bass reduce', bands: [-5, -4, -3, -1.5, -0.5, 0, 0, 0, 0, 0] },
  { id: 'treble-boost', name: 'Treble boost', bands: [0, 0, 0, 0, 0, 0.5, 1.5, 3, 4, 4.5] },
  { id: 'treble-reduce', name: 'Treble reduce', bands: [0, 0, 0, 0, 0, -0.5, -1.5, -3, -4, -4.5] },
  { id: 'vocal', name: 'Vocal presence', bands: [-2, -1.5, -0.5, 0.5, 2, 3, 2.5, 1.5, 0, -1] },
  { id: 'loudness', name: 'Loudness', bands: [4, 3, 1, 0, -1, -1, 0, 1.5, 3, 3.5] },
  { id: 'acoustic', name: 'Acoustic', bands: [3, 2.5, 1.5, 0.5, 1, 1, 2, 2.5, 2, 1] },
  { id: 'electronic', name: 'Electronic', bands: [4, 3.5, 1, 0, -1.5, 1, 0.5, 1, 3, 4] },
  { id: 'classical', name: 'Classical', bands: [3, 2.5, 2, 1, -0.5, -0.5, 0, 1.5, 2, 2.5] },
  { id: 'rock', name: 'Rock', bands: [4, 3, 2, 0.5, -0.5, -0.5, 1, 2, 3, 3.5] },
  { id: 'hip-hop', name: 'Hip-hop', bands: [5, 4, 1.5, 2, -0.5, -0.5, 1, -0.5, 1.5, 2] },
  { id: 'late-night', name: 'Late night', bands: [-3, -2, -1, 0, 0.5, 1, 1, 0, -1, -2] }
]

/** Pre-amp that keeps the EQ from adding level: compensates the largest boost. */
export function autoPreampDb(bands: number[]): number {
  const maxBoost = Math.max(0, ...bands)
  return -Math.round(maxBoost * 10) / 10
}
