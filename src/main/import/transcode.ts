/**
 * ffmpeg-based audio conversion / extraction for imports (direct downloads in another format, audio
 * extracted from local videos, yt-dlp results in a container Resona can't play).
 */
import { promises as fs } from 'node:fs'
import type { AudioFormat, AudioQuality } from '@shared/types'
import { findFfmpeg, runTool } from '../system/tools'
import {
  CanceledError,
  FFMPEG_MISSING,
  audioOutputPlan,
  buildFfmpegAudioArgs,
  mapFfmpegError,
  parseFfmpegAudioCodec,
  parseFfmpegDuration,
  parseFfmpegProgressLine
} from './helpers'
import type { JobContext } from './jobs'

export async function requireFfmpeg(): Promise<string> {
  const ff = await findFfmpeg()
  if (!ff) throw new Error(FFMPEG_MISSING)
  return ff.path
}

async function run(ctx: JobContext, ffmpeg: string, args: string[], onStdoutLine?: (line: string) => void): Promise<{ code: number | null; stderr: string }> {
  ctx.throwIfCanceled()
  let result
  try {
    result = await runTool(ffmpeg, args, { lowPriority: true, onSpawn: (c) => ctx.track(c), onStdoutLine })
  } catch (err) {
    throw new Error(`ffmpeg could not be started (${(err as Error).message}). Check its location in Settings › Library.`)
  }
  if (result.killed || ctx.canceled) throw new CanceledError()
  return result
}

/** Audio codec and duration of `input`, read from `ffmpeg -i` (works without ffprobe). */
export async function probeAudio(ctx: JobContext, input: string): Promise<{ codec: string | null; durationMs: number | null }> {
  const ffmpeg = await requireFfmpeg()
  const r = await run(ctx, ffmpeg, ['-hide_banner', '-nostdin', '-i', input])
  return { codec: parseFfmpegAudioCodec(r.stderr), durationMs: parseFfmpegDuration(r.stderr) }
}

/**
 * Converts the first audio stream of `input` to `format` ("original" = stream copy into a fitting
 * container when possible) and writes `<outputBase>.<ext>`. Returns the output path.
 * `onProgress` receives 0..1 when the duration is known.
 */
export async function convertAudio(
  ctx: JobContext,
  input: string,
  outputBase: string,
  format: AudioFormat,
  quality: AudioQuality,
  onProgress?: (fraction: number) => void
): Promise<string> {
  const ffmpeg = await requireFfmpeg()
  const { codec, durationMs } = await probeAudio(ctx, input)
  if (!codec) throw new Error('This file has no audio track Resona can read.')
  const plan = audioOutputPlan(format, quality, codec)
  const output = `${outputBase}.${plan.ext}`
  const r = await run(ctx, ffmpeg, buildFfmpegAudioArgs(input, output, plan.args), (line) => {
    const pos = parseFfmpegProgressLine(line)
    if (pos !== null && durationMs) onProgress?.(Math.min(1, pos / durationMs))
  }).catch(async (err) => {
    await fs.rm(output, { force: true }).catch(() => undefined)
    throw err
  })
  if (r.code !== 0) {
    await fs.rm(output, { force: true }).catch(() => undefined)
    throw new Error(mapFfmpegError(r.stderr, r.code))
  }
  return output
}
