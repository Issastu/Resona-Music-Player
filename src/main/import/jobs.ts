/**
 * Import job registry: a FIFO queue running at most two jobs at a time, cancellation (kills helper
 * processes, aborts fetches, removes the job's temp folder) and `import.job` broadcasts — status changes
 * immediately, progress at most 5× per second per job.
 */
import type { ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { ImportJob, ImportJobStatus } from '@shared/types'
import { broadcast } from '../ipc'
import { paths } from '../paths'
import { killTree } from '../system/tools'
import { CanceledError, describeError } from './helpers'
import { removeQuietly } from './fsutil'

export type JobPatch = Partial<Pick<ImportJob, 'status' | 'progress' | 'speed' | 'eta' | 'message' | 'label' | 'trackIds'>>

export interface JobContext {
  readonly id: string
  /** Aborted when the job is canceled. */
  readonly signal: AbortSignal
  readonly canceled: boolean
  throwIfCanceled(): void
  update(patch: JobPatch): void
  /** Registers a helper process so cancel() can kill it. */
  track(child: ChildProcess): void
  /** The job's private temp folder (created on first use, deleted when the job ends). */
  workDir(): Promise<string>
}

/** What a job's run function resolves with; the runner then marks the job done. */
export interface JobResult {
  message?: string | null
}

interface JobState {
  job: ImportJob
  run: (ctx: JobContext) => Promise<JobResult | void>
  abort: AbortController
  children: Set<ChildProcess>
  canceled: boolean
  workDir: string | null
  lastEmit: number
  timer: NodeJS.Timeout | null
}

const CONCURRENCY = 2
const EMIT_INTERVAL_MS = 200
const MAX_FINISHED_KEPT = 200
const TERMINAL: ReadonlySet<ImportJobStatus> = new Set<ImportJobStatus>(['done', 'error', 'canceled'])

const jobs = new Map<string, JobState>()
const queue: JobState[] = []
let running = 0

export function isTerminal(status: ImportJobStatus): boolean {
  return TERMINAL.has(status)
}

function snapshot(job: ImportJob): ImportJob {
  return { ...job, trackIds: [...job.trackIds] }
}

function emitNow(state: JobState): void {
  if (state.timer) {
    clearTimeout(state.timer)
    state.timer = null
  }
  state.lastEmit = Date.now()
  broadcast('import.job', snapshot(state.job))
}

function emit(state: JobState, immediate: boolean): void {
  const since = Date.now() - state.lastEmit
  if (immediate || since >= EMIT_INTERVAL_MS) emitNow(state)
  else if (!state.timer) state.timer = setTimeout(() => emitNow(state), EMIT_INTERVAL_MS - since)
}

function update(state: JobState, patch: JobPatch): void {
  const job = state.job
  if (TERMINAL.has(job.status)) return // a finished job never changes again
  const statusChanged = patch.status !== undefined && patch.status !== job.status
  Object.assign(job, patch)
  if (patch.progress !== undefined) {
    const p = patch.progress
    job.progress = Number.isFinite(p) && p >= 0 ? Math.min(1, p) : -1
  }
  if (patch.trackIds) job.trackIds = [...patch.trackIds]
  if (statusChanged && TERMINAL.has(job.status)) job.finishedAt = Date.now()
  emit(state, statusChanged)
}

function context(state: JobState): JobContext {
  return {
    id: state.job.id,
    signal: state.abort.signal,
    get canceled() {
      return state.canceled
    },
    throwIfCanceled() {
      if (state.canceled) throw new CanceledError()
    },
    update: (patch) => update(state, patch),
    track(child) {
      state.children.add(child)
      child.once('exit', () => state.children.delete(child))
      if (state.canceled) killTree(child)
    },
    async workDir() {
      if (!state.workDir) {
        const dir = join(paths().temp, `import-${state.job.id}`)
        await fs.mkdir(dir, { recursive: true })
        state.workDir = dir
      }
      return state.workDir
    }
  }
}

async function execute(state: JobState): Promise<void> {
  running++
  try {
    const result = await state.run(context(state))
    // A run that completed is done, even if cancel was clicked during its last (non-cancelable) step.
    update(state, {
      status: 'done',
      progress: 1,
      speed: null,
      eta: null,
      ...(result && result.message !== undefined ? { message: result.message } : {})
    })
  } catch (err) {
    if (state.canceled || err instanceof CanceledError) {
      update(state, { status: 'canceled', speed: null, eta: null })
    } else {
      console.warn(`[import] job ${state.job.id} failed:`, err)
      update(state, { status: 'error', speed: null, eta: null, message: describeError(err) })
    }
  } finally {
    for (const child of state.children) killTree(child)
    state.children.clear()
    if (state.workDir) {
      await removeQuietly(state.workDir)
      state.workDir = null
    }
    running--
    pump()
  }
}

function pump(): void {
  while (running < CONCURRENCY && queue.length) {
    const next = queue.shift() as JobState
    void execute(next)
  }
}

function pruneFinished(): void {
  const finished = [...jobs.values()].filter((s) => TERMINAL.has(s.job.status))
  for (const s of finished.slice(0, Math.max(0, finished.length - MAX_FINISHED_KEPT))) jobs.delete(s.job.id)
}

/** Queues a job and returns its id immediately. */
export function enqueueJob(
  init: { kind: ImportJob['kind']; label: string; source: string },
  run: (ctx: JobContext) => Promise<JobResult | void>
): string {
  const job: ImportJob = {
    id: randomUUID(),
    kind: init.kind,
    label: init.label,
    source: init.source,
    status: 'queued',
    progress: 0,
    speed: null,
    eta: null,
    message: null,
    trackIds: [],
    createdAt: Date.now(),
    finishedAt: null
  }
  const state: JobState = {
    job,
    run,
    abort: new AbortController(),
    children: new Set(),
    canceled: false,
    workDir: null,
    lastEmit: 0,
    timer: null
  }
  pruneFinished()
  jobs.set(job.id, state)
  queue.push(state)
  emitNow(state)
  pump()
  return job.id
}

export function cancelJob(id: string): void {
  const state = jobs.get(id)
  if (!state || TERMINAL.has(state.job.status)) return
  state.canceled = true
  const queued = queue.indexOf(state)
  if (queued >= 0) {
    queue.splice(queued, 1)
    update(state, { status: 'canceled' })
    return
  }
  state.abort.abort()
  for (const child of state.children) killTree(child)
}

/** Cancels everything (app shutdown): helper processes must not outlive the app on Windows. */
export function cancelAllJobs(): void {
  for (const id of [...jobs.keys()]) cancelJob(id)
}

/** All jobs, newest first. */
export function listJobs(): ImportJob[] {
  return [...jobs.values()].map((s) => snapshot(s.job)).reverse()
}

export function clearFinishedJobs(): void {
  for (const [id, s] of jobs) {
    if (!TERMINAL.has(s.job.status)) continue
    if (s.timer) clearTimeout(s.timer)
    jobs.delete(id)
  }
}
