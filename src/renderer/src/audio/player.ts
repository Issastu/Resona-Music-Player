/**
 * Playback controller: queue, transitions (cut / gapless / crossfade), volume profiles, loudness
 * normalisation, statistics tracking, session persistence, media keys and the sleep timer.
 * UI components read `usePlayer` and call the exported `player` actions.
 */
import { create } from 'zustand'
import {
  autoPreampDb,
  effectiveDynamics,
  normalizationGain,
  resolveVolume,
  type NormalizationDecision
} from '@shared/audio'
import type { Settings } from '@shared/settings'
import type { PlayContext, PlayerCommand, PlayerSnapshot, QueueItem, RepeatMode, SavedSession, Track, VolumeSource } from '@shared/types'
import { AudioEngine, type DeckIndex } from './engine'
import { invoke, on } from '../lib/api'
import { artUrl, mediaUrl } from '../lib/art'
import { getTrack, useLibrary } from '../state/library'
import { usePlaylists } from '../state/playlists'
import { getSettings, useSettingsStore, updateSettings } from '../state/settings'
import { errorMessage, toast } from '../state/ui'
import { t } from '../i18n'

export type SleepTimer = { mode: 'off' } | { mode: 'time'; endsAt: number; minutes: number } | { mode: 'track' }

export interface PlayerState {
  ready: boolean
  queue: QueueItem[]
  index: number
  context: PlayContext | null
  shuffle: boolean
  repeat: RepeatMode
  playing: boolean
  buffering: boolean
  positionMs: number
  durationMs: number
  volume: number
  volumeSource: VolumeSource
  muted: boolean
  normalization: NormalizationDecision | null
  error: string | null
  videoVisible: boolean
  sleep: SleepTimer
  meter: { compressorDb: number; limiterDb: number }
}

export const usePlayer = create<PlayerState>(() => ({
  ready: false,
  queue: [],
  index: -1,
  context: null,
  shuffle: false,
  repeat: 'off',
  playing: false,
  buffering: false,
  positionMs: 0,
  durationMs: 0,
  volume: 0.7,
  volumeSource: 'default',
  muted: false,
  normalization: null,
  error: null,
  videoVisible: true,
  sleep: { mode: 'off' },
  meter: { compressorDb: 0, limiterDb: 0 }
}))

const set = usePlayer.setState
const get = usePlayer.getState

let uidCounter = 0
const newUid = () => `${Date.now().toString(36)}-${(uidCounter++).toString(36)}`

export function currentItem(): QueueItem | null {
  const s = get()
  return s.index >= 0 ? (s.queue[s.index] ?? null) : null
}

export function currentTrack(): Track | null {
  const item = currentItem()
  return item ? (getTrack(item.trackId) ?? null) : null
}

/* ───────────────────────────── statistics tracker ───────────────────────────── */

class PlayTracker {
  private playId: number | null = null
  private pending: Promise<number | null> | null = null
  private listened = 0
  private lastTick: number | null = null
  private lastSent = 0
  private info: { trackId: number; playlistId: number | null; durationMs: number } | null = null
  private started = false

  /** Arm the tracker for a track. Nothing is recorded until audio is actually heard. */
  begin(trackId: number, playlistId: number | null, durationMs: number): void {
    this.info = { trackId, playlistId, durationMs }
    this.started = false
    this.listened = 0
    this.lastTick = null
    this.playId = null
    this.pending = null
  }

  tick(playing: boolean): void {
    if (!this.info) return
    const now = performance.now()
    if (playing && !this.started) {
      this.started = true
      this.lastSent = now
      const p = invoke('stats.beginPlay', { ...this.info }).catch(() => null)
      this.pending = p
      void p.then((id) => {
        if (this.pending === p) this.playId = id
      })
    }
    if (playing && this.lastTick !== null) this.listened += Math.min(now - this.lastTick, 1500)
    this.lastTick = playing ? now : null
    if (this.started && now - this.lastSent > 15000) {
      this.lastSent = now
      void this.send(this.pending)
    }
  }

  private async send(pending: Promise<number | null> | null, final?: { completed: boolean; skipped: boolean }): Promise<void> {
    const listenedMs = Math.round(this.listened)
    const id = pending ? await pending : null
    if (id === null) return
    await invoke('stats.updatePlay', { playId: id, listenedMs, final }).catch(() => undefined)
  }

  finish(completed: boolean, skipped: boolean): void {
    if (!this.info) return
    this.tick(false)
    if (this.started) void this.send(this.pending, { completed, skipped: skipped && !completed })
    this.info = null
    this.started = false
    this.playId = null
    this.pending = null
  }

  flushSync(): void {
    if (this.playId !== null) void invoke('stats.updatePlay', { playId: this.playId, listenedMs: Math.round(this.listened) })
  }
}

/* ───────────────────────────── controller ───────────────────────────── */

const FADE_IN = 0.12
const FADE_OUT = 0.08

class PlayerController {
  engine: AudioEngine | null = null
  private tracker = new PlayTracker()
  private transitioning = false
  private prepared: { uid: string; deck: DeckIndex; ready: boolean; failed: boolean } | null = null
  private consecutiveErrors = 0
  private lastStoreUpdate = 0
  private lastSave = 0
  private lastSnapshotKey = ''
  private lastSnapshotAt = 0
  private volumeSaveTimer: number | null = null
  private sleepFading = false
  private startToken = 0
  private settingsKey = ''

  /* ───────── lifecycle ───────── */

  async init(): Promise<void> {
    const s = getSettings()
    this.engine = await this.createEngine(s)
    this.applySettings(s, null)
    useSettingsStore.subscribe((st, prev) => {
      if (st.settings && prev.settings && st.settings !== prev.settings) this.applySettings(st.settings, prev.settings)
    })
    this.listen()
    this.installMediaSession()
    window.setInterval(() => this.onTick(), 50)
    window.addEventListener('beforeunload', () => this.saveSessionSync())
    if (s.general.restoreSession) await this.restoreSession(s)
    set({ ready: true })
  }

  private async createEngine(s: Settings): Promise<AudioEngine> {
    const engine = await AudioEngine.create({
      sampleRate: s.audio.sampleRate === 'auto' ? null : Number(s.audio.sampleRate),
      oversampling: s.audio.oversampling
    })
    engine.on('ended', (deck) => this.onEnded(deck))
    engine.on('error', (deck, message) => this.onError(deck, message))
    engine.on('playstate', () => this.syncPlayState())
    engine.on('durationchange', () => {
      const d = engine.activeElement.duration
      if (Number.isFinite(d)) {
        set({ durationMs: d * 1000 })
        const tr = currentTrack()
        if (tr && Math.abs(tr.durationMs - d * 1000) > 1500) void invoke('library.reportDuration', tr.id, Math.round(d * 1000))
      }
    })
    engine.on('meter', (meter) => {
      const cur = get().meter
      if (Math.abs(cur.compressorDb - meter.compressorDb) > 0.05 || Math.abs(cur.limiterDb - meter.limiterDb) > 0.05) set({ meter })
    })
    return engine
  }

  /** Rebuild the audio graph (sample rate / oversampling changes) without losing the place. */
  private async rebuildEngine(s: Settings): Promise<void> {
    const old = this.engine
    if (!old) return
    const wasPlaying = get().playing
    const pos = old.activeElement.currentTime * 1000
    this.engine = null
    await old.dispose()
    this.prepared = null
    this.engine = await this.createEngine(s)
    this.applySettings(s, null)
    const idx = get().index
    if (idx >= 0) await this.startItem(idx, { autoplay: wasPlaying, startMs: pos, reason: 'restore' })
  }

  private applySettings(s: Settings, prev: Settings | null): void {
    const e = this.engine
    if (!e) return
    const a = s.audio
    if (prev && (a.sampleRate !== prev.audio.sampleRate || a.oversampling !== prev.audio.oversampling)) {
      void this.rebuildEngine(s)
      return
    }
    e.setEq(a.eq.enabled, a.eq.bands, a.eq.autoPreamp ? autoPreampDb(a.eq.bands) : a.eq.preampDb)
    const dyn = effectiveDynamics(a.preset, a.custom)
    const dynKey = JSON.stringify([dyn, a.useReplayGainTags])
    e.setDynamics(dyn)
    e.setRate(s.playback.playbackRate, s.playback.preservePitch)
    if (!prev || prev.audio.outputDeviceId !== a.outputDeviceId) {
      e.setSink(a.outputDeviceId).catch((err) => {
        if (a.outputDeviceId !== 'default') {
          toast(t('The selected output device is unavailable. Using the system default.'), 'error')
          void updateSettings({ audio: { outputDeviceId: 'default' } })
        } else console.warn(err)
      })
    }
    if (prev && (dynKey !== this.settingsKey || prev.playback.defaultVolume !== s.playback.defaultVolume)) {
      this.refreshLevels(0.6)
    }
    this.settingsKey = dynKey
  }

  private listen(): void {
    on('player.command', (cmd) => this.command(cmd))
    on('app.openFiles', ({ paths }) => this.openFiles(paths))
    // Track metadata/loudness/volume edits → re-resolve the levels of what is playing.
    useLibrary.subscribe((st, prev) => {
      if (st.byId === prev.byId) return
      const item = currentItem()
      if (!item) return
      const before = prev.byId.get(item.trackId)
      const after = st.byId.get(item.trackId)
      if (after && before !== after) {
        if (before?.volume !== after.volume || before?.loudness !== after.loudness || before?.replayGain !== after.replayGain) {
          this.refreshLevels(before?.loudness !== after.loudness ? 1.5 : 0.3)
        }
      }
    })
    usePlaylists.subscribe((st, prev) => {
      if (st.profiles === prev.profiles) return
      const item = currentItem()
      if (item?.playlistId != null && st.profiles.get(item.playlistId) !== prev.profiles.get(item.playlistId)) this.refreshLevels(0.3)
    })
  }

  /* ───────── levels ───────── */

  private levelsFor(item: QueueItem, track: Track): { volume: number; source: VolumeSource; norm: NormalizationDecision } {
    const s = getSettings()
    const profile = item.playlistId != null ? usePlaylists.getState().profiles.get(item.playlistId) : undefined
    const v = resolveVolume({
      playlistVolume: profile ? profile[track.id] : null,
      trackVolume: track.volume,
      defaultVolume: s.playback.defaultVolume
    })
    const norm = normalizationGain(track.loudness, track.replayGain, effectiveDynamics(s.audio.preset, s.audio.custom), s.audio.useReplayGainTags)
    return { volume: v.volume, source: v.source, norm }
  }

  /** Re-resolve volume + normalisation for the active (and prepared) deck and ramp to them. */
  refreshLevels(rampSec: number): void {
    const e = this.engine
    const item = currentItem()
    const track = currentTrack()
    if (!e || !item || !track) return
    const lv = this.levelsFor(item, track)
    e.setDeckNorm(e.active, lv.norm.gainDb, rampSec)
    e.setDeckVolume(e.active, lv.volume, rampSec)
    set({ volume: lv.volume, volumeSource: lv.source, normalization: lv.norm })
    if (this.prepared?.ready) {
      const next = get().queue.find((q) => q.uid === this.prepared?.uid)
      const nt = next ? getTrack(next.trackId) : undefined
      if (next && nt) {
        const nl = this.levelsFor(next, nt)
        e.setDeckLevels(e.decks[this.prepared.deck], nl.norm.gainDb, nl.volume, 0)
      }
    }
  }

  private async ensureProfile(playlistId: number | null): Promise<void> {
    if (playlistId == null) return
    if (!usePlaylists.getState().profiles.has(playlistId)) await usePlaylists.getState().loadProfile(playlistId).catch(() => undefined)
  }

  /* ───────── starting tracks ───────── */

  private async startItem(
    index: number,
    opts: { autoplay: boolean; startMs?: number; reason: 'user' | 'auto' | 'restore' | 'error-skip' }
  ): Promise<void> {
    const e = this.engine
    const s = get()
    const item = s.queue[index]
    if (!e || !item) return
    const token = ++this.startToken
    const track = getTrack(item.trackId)
    const prevItem = currentItem()
    if (prevItem && opts.reason !== 'restore') {
      const pos = e.activeElement.currentTime * 1000
      const dur = get().durationMs
      const completed = opts.reason === 'auto' || (dur > 0 && dur - pos < 3000)
      this.tracker.finish(completed, opts.reason === 'user' && !completed)
    }
    if (!track || track.deletedAt !== null || track.missing) {
      set({ index, error: track?.missing ? t('The file for this track is missing.') : t('This track is no longer in your library.') })
      if (opts.reason !== 'restore') this.skipAfterError()
      return
    }
    await this.ensureProfile(item.playlistId)
    if (token !== this.startToken) return
    const lv = this.levelsFor(item, track)
    set({
      index,
      error: null,
      positionMs: opts.startMs ?? 0,
      durationMs: track.durationMs,
      volume: lv.volume,
      volumeSource: lv.source,
      normalization: lv.norm,
      playing: opts.autoplay
    })

    const usePrepared = this.prepared && this.prepared.uid === item.uid && this.prepared.ready && !opts.startMs
    const wasPlaying = !e.activeElement.paused
    if (wasPlaying) await e.fadeDeck(e.active, 0, FADE_OUT)
    if (token !== this.startToken) return

    if (usePrepared && this.prepared) {
      const deck = e.decks[this.prepared.deck]
      if (deck !== e.active) {
        e.active.el.pause()
        e.unload(e.active)
        e.setDeckLevels(deck, lv.norm.gainDb, lv.volume, 0)
        e.swap()
      }
    } else {
      e.unload(e.standby)
      e.active.el.pause()
      e.setDeckLevels(e.active, lv.norm.gainDb, lv.volume, 0)
      void e.fadeDeck(e.active, 0, 0)
      try {
        await e.load(e.active, mediaUrl(track.id), track.id, opts.startMs ?? 0)
      } catch (err) {
        if ((err as Error).message === 'superseded' || token !== this.startToken) return
        // the engine 'error' event reports and skips
        return
      }
    }
    this.prepared = null
    if (token !== this.startToken) return
    this.consecutiveErrors = 0
    this.tracker.begin(track.id, item.playlistId, track.durationMs)
    if (opts.autoplay) {
      await e.resume()
      try {
        await e.activeElement.play()
        void e.fadeDeck(e.active, 1, opts.reason === 'restore' ? 0.6 : FADE_IN)
      } catch (err) {
        if (token === this.startToken) set({ playing: false, error: errorMessage(err) })
      }
    } else {
      void e.fadeDeck(e.active, 1, 0)
    }
    this.afterTrackStarted(track, opts.reason)
  }

  private afterTrackStarted(track: Track, reason: string): void {
    if (!track.loudness && !track.analysisError) void invoke('library.analyze', [track.id], true).catch(() => undefined)
    this.updateMediaSession(track)
    if (reason === 'auto' || reason === 'user') {
      void invoke('app.notifyTrack', { title: track.title, artist: track.artist, album: track.album, artworkId: track.artworkId })
    }
    this.saveSession(true)
    this.sendSnapshot(true)
  }

  private skipAfterError(): void {
    this.consecutiveErrors++
    if (this.consecutiveErrors > 5) {
      set({ playing: false })
      toast(t('Several tracks in a row could not be played. Playback stopped.'), 'error')
      return
    }
    const next = this.nextIndex(true)
    if (next !== null) window.setTimeout(() => void this.startItem(next, { autoplay: get().playing, reason: 'error-skip' }), 1200)
    else set({ playing: false })
  }

  private onError(deck: DeckIndex, message: string): void {
    const e = this.engine
    if (!e) return
    if (deck !== e.activeIndexValue) {
      if (this.prepared?.deck === deck) this.prepared = { ...this.prepared, failed: true, ready: false }
      return
    }
    const tr = currentTrack()
    set({ error: message, buffering: false })
    toast(tr ? t('Couldn’t play “{title}”. {message}', { title: tr.title, message }) : message, 'error')
    this.skipAfterError()
  }

  /* ───────── transitions ───────── */

  /** Index of the next item to play automatically (null at the end of the queue). */
  private nextIndex(ignoreRepeatOne = false): number | null {
    const s = get()
    if (!s.queue.length) return null
    if (s.repeat === 'one' && !ignoreRepeatOne) return s.index
    if (s.index + 1 < s.queue.length) return s.index + 1
    return s.repeat === 'all' ? 0 : null
  }

  private async prepare(index: number): Promise<void> {
    const e = this.engine
    const item = get().queue[index]
    if (!e || !item) return
    const track = getTrack(item.trackId)
    if (!track || track.missing || track.deletedAt !== null) return
    const deck = e.standby
    this.prepared = { uid: item.uid, deck: deck.index, ready: false, failed: false }
    await this.ensureProfile(item.playlistId)
    try {
      await e.load(deck, mediaUrl(track.id), track.id, 0)
      if (this.prepared?.uid !== item.uid) return
      const lv = this.levelsFor(item, track)
      e.setDeckLevels(deck, lv.norm.gainDb, lv.volume, 0)
      void e.fadeDeck(deck, 0, 0)
      this.prepared = { uid: item.uid, deck: deck.index, ready: true, failed: false }
      if (!track.loudness && !track.analysisError) void invoke('library.analyze', [track.id], true).catch(() => undefined)
    } catch {
      if (this.prepared?.uid === item.uid) this.prepared = { ...this.prepared, failed: true }
    }
  }

  private async autoAdvance(next: number, mode: 'crossfade' | 'gapless', seconds = 0): Promise<void> {
    const e = this.engine
    const item = get().queue[next]
    const track = item ? getTrack(item.trackId) : undefined
    if (!e || !item || !track) return
    this.transitioning = true
    this.tracker.finish(true, false)
    const lv = this.levelsFor(item, track)
    this.startToken++
    set({
      index: next,
      error: null,
      positionMs: 0,
      durationMs: track.durationMs,
      volume: lv.volume,
      volumeSource: lv.source,
      normalization: lv.norm
    })
    try {
      if (mode === 'crossfade') await e.crossfade(seconds)
      else await e.gaplessSwitch()
    } catch (err) {
      console.warn('[player] transition failed', err)
    }
    this.prepared = null
    this.tracker.begin(track.id, item.playlistId, track.durationMs)
    this.afterTrackStarted(track, 'auto')
    window.setTimeout(
      () => {
        this.transitioning = false
        if (e === this.engine && !this.prepared) e.unload(e.standby)
      },
      mode === 'crossfade' ? seconds * 1000 + 300 : 300
    )
  }

  private onEnded(deck: DeckIndex): void {
    const e = this.engine
    if (!e || deck !== e.activeIndexValue || this.transitioning) return
    const s = get()
    if (s.sleep.mode === 'track') {
      this.tracker.finish(true, false)
      set({ playing: false, sleep: { mode: 'off' } })
      toast(t('Sleep timer: playback paused.'))
      return
    }
    if (s.repeat === 'one') {
      this.tracker.finish(true, false)
      e.activeElement.currentTime = 0
      void e.activeElement.play()
      const tr = currentTrack()
      if (tr) this.tracker.begin(tr.id, currentItem()?.playlistId ?? null, tr.durationMs)
      return
    }
    const next = this.nextIndex()
    if (next === null) {
      this.tracker.finish(true, false)
      set({ playing: false, positionMs: 0 })
      e.activeElement.currentTime = 0
      this.saveSession(true)
      this.sendSnapshot(true)
      return
    }
    if (this.prepared?.ready && this.prepared.uid === s.queue[next]?.uid) void this.autoAdvance(next, 'gapless')
    else void this.startItem(next, { autoplay: true, reason: 'auto' })
  }

  private actuallyPlaying(): boolean {
    const e = this.engine
    if (!e) return false
    const el = e.activeElement
    return !el.paused && !el.ended && !el.seeking && el.readyState >= 3 && e.ctx.state === 'running'
  }

  private onTick(): void {
    const e = this.engine
    if (!e) return
    const el = e.activeElement
    const now = performance.now()
    const playing = this.actuallyPlaying()
    this.tracker.tick(playing)
    const s = get()
    const pos = el.currentTime * 1000
    if (now - this.lastStoreUpdate > 200) {
      this.lastStoreUpdate = now
      const buffering = !el.paused && el.readyState < 3 && Boolean(el.getAttribute('src'))
      if (Math.abs(s.positionMs - pos) > 150 || s.buffering !== buffering) set({ positionMs: pos, buffering })
    }
    this.checkSleep()
    if (s.playing && now - this.lastSave > 5000) this.saveSession(false)
    this.sendSnapshot(false)
    if (!s.playing || this.transitioning || s.index < 0 || el.paused) return

    const dur = Number.isFinite(el.duration) ? el.duration * 1000 : s.durationMs
    if (!dur) return
    const remaining = (dur - pos) / (el.playbackRate || 1)
    const next = this.nextIndex()
    if (next === null || s.repeat === 'one' || s.sleep.mode === 'track') return
    const nextItem = s.queue[next]
    if (!nextItem) return
    if (remaining < 25000 && (!this.prepared || this.prepared.uid !== nextItem.uid)) {
      void this.prepare(next)
      return
    }
    if (!this.prepared?.ready || this.prepared.uid !== nextItem.uid) return
    const settings = getSettings()
    const cf = settings.playback.crossfade ? settings.playback.crossfadeSeconds : 0
    const nextTrack = getTrack(nextItem.trackId)
    if (cf > 0 && dur > cf * 2000 + 5000 && (nextTrack?.durationMs ?? 0) > cf * 2000 + 5000 && remaining <= cf * 1000) {
      void this.autoAdvance(next, 'crossfade', cf)
    } else if (settings.playback.gapless && cf === 0 && remaining <= Math.max(25, e.latency * 1000 * 0.5)) {
      void this.autoAdvance(next, 'gapless')
    }
  }

  private syncPlayState(): void {
    const e = this.engine
    if (!e) return
    const el = e.activeElement
    const playing = !el.paused
    if (playing !== get().playing && !this.transitioning) set({ playing })
    this.sendSnapshot(true)
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused'
  }

  /* ───────── public actions ───────── */

  async playTracks(trackIds: number[], startIndex: number, context: PlayContext, playlistId: number | null = null): Promise<void> {
    const ids = trackIds.filter((id) => {
      const tr = getTrack(id)
      return tr && tr.deletedAt === null
    })
    if (!ids.length) return
    const startId = trackIds[startIndex]
    let start = Math.max(0, ids.indexOf(startId))
    let items: QueueItem[] = ids.map((trackId, i) => ({ uid: newUid(), trackId, playlistId, manual: false, order: i }))
    if (get().shuffle) {
      const first = items[start]
      const rest = shuffleArray(items.filter((_, i) => i !== start))
      items = [first, ...rest]
      start = 0
    }
    this.prepared = null
    set({ queue: items, context })
    await this.startItem(start, { autoplay: true, reason: 'user' })
  }

  /** Shuffle-play a list from a random track. */
  async shufflePlay(trackIds: number[], context: PlayContext, playlistId: number | null = null): Promise<void> {
    if (!trackIds.length) return
    if (!get().shuffle) set({ shuffle: true })
    await this.playTracks(trackIds, Math.floor(Math.random() * trackIds.length), context, playlistId)
  }

  playNext(trackIds: number[], playlistId: number | null = null): void {
    const s = get()
    if (s.index < 0) {
      void this.playTracks(trackIds, 0, { type: 'queue', id: null, label: t('Queue') }, playlistId)
      return
    }
    const items = trackIds.map((trackId) => ({ uid: newUid(), trackId, playlistId, manual: true, order: -1 }))
    const queue = [...s.queue]
    queue.splice(s.index + 1, 0, ...items)
    this.prepared = null
    set({ queue })
    this.saveSession(true)
    toast(trackIds.length === 1 ? t('Playing next') : t('{n} tracks will play next', { n: trackIds.length }))
  }

  addToQueue(trackIds: number[], playlistId: number | null = null): void {
    const s = get()
    if (s.index < 0) {
      void this.playTracks(trackIds, 0, { type: 'queue', id: null, label: t('Queue') }, playlistId)
      return
    }
    // After the current track and any tracks already queued by hand.
    let at = s.index + 1
    while (at < s.queue.length && s.queue[at].manual) at++
    const items = trackIds.map((trackId) => ({ uid: newUid(), trackId, playlistId, manual: true, order: -1 }))
    const queue = [...s.queue]
    queue.splice(at, 0, ...items)
    if (this.prepared && at === s.index + 1) this.prepared = null
    set({ queue })
    this.saveSession(true)
    toast(trackIds.length === 1 ? t('Added to queue') : t('{n} tracks added to queue', { n: trackIds.length }))
  }

  removeFromQueue(uids: string[]): void {
    const s = get()
    const remove = new Set(uids)
    const current = currentItem()
    if (current && remove.has(current.uid)) remove.delete(current.uid)
    const queue = s.queue.filter((q) => !remove.has(q.uid))
    const index = current ? queue.findIndex((q) => q.uid === current.uid) : -1
    if (this.prepared && remove.has(this.prepared.uid)) this.prepared = null
    set({ queue, index })
    this.saveSession(true)
  }

  moveQueueItems(uids: string[], toIndex: number): void {
    const s = get()
    const moving = new Set(uids)
    const current = currentItem()
    const before = s.queue.slice(0, toIndex).filter((q) => !moving.has(q.uid)).length
    const rest = s.queue.filter((q) => !moving.has(q.uid))
    const block = s.queue.filter((q) => moving.has(q.uid))
    rest.splice(before, 0, ...block)
    const index = current ? rest.findIndex((q) => q.uid === current.uid) : -1
    this.prepared = null
    set({ queue: rest, index })
    this.saveSession(true)
  }

  /** Remove everything except the current track. */
  clearQueue(): void {
    const current = currentItem()
    this.prepared = null
    set({ queue: current ? [{ ...current, order: 0 }] : [], index: current ? 0 : -1 })
    this.saveSession(true)
  }

  async jumpTo(index: number): Promise<void> {
    await this.startItem(index, { autoplay: true, reason: 'user' })
  }

  async toggle(): Promise<void> {
    if (get().playing) await this.pause()
    else await this.play()
  }

  async play(): Promise<void> {
    const e = this.engine
    if (!e) return
    if (get().index < 0) {
      // Nothing queued: play the library from the top.
      const all = [...useLibrary.getState().byId.values()].filter((t) => t.deletedAt === null && !t.missing)
      if (all.length) await this.playTracks(all.map((t) => t.id), 0, { type: 'library', id: null, label: t('Songs') })
      return
    }
    if (!e.activeElement.getAttribute('src')) {
      await this.startItem(get().index, { autoplay: true, startMs: get().positionMs, reason: 'user' })
      return
    }
    set({ playing: true })
    await e.resume()
    try {
      await e.activeElement.play()
      if (getSettings().playback.fadeOnPause) void e.fadeDeck(e.active, 1, FADE_IN)
      else void e.fadeDeck(e.active, 1, 0)
    } catch (err) {
      set({ playing: false, error: errorMessage(err) })
    }
  }

  async pause(): Promise<void> {
    const e = this.engine
    if (!e) return
    set({ playing: false })
    if (getSettings().playback.fadeOnPause && !e.activeElement.paused) await e.fadeDeck(e.active, 0, FADE_OUT)
    if (!get().playing) {
      e.activeElement.pause()
      if (!this.transitioning) e.standby.el.pause()
    }
    this.saveSession(true)
  }

  async next(): Promise<void> {
    const s = get()
    if (s.index < 0) return
    const next = s.index + 1 < s.queue.length ? s.index + 1 : s.repeat !== 'off' ? 0 : null
    if (next === null) {
      toast(t('End of the queue'))
      return
    }
    await this.startItem(next, { autoplay: true, reason: 'user' })
  }

  async previous(): Promise<void> {
    const e = this.engine
    const s = get()
    if (!e || s.index < 0) return
    if (e.activeElement.currentTime > 3 || (s.index === 0 && s.repeat === 'off')) {
      this.seek(0)
      return
    }
    const prev = s.index > 0 ? s.index - 1 : s.queue.length - 1
    await this.startItem(prev, { autoplay: true, reason: 'user' })
  }

  seek(ms: number): void {
    const e = this.engine
    if (!e || get().index < 0) return
    const el = e.activeElement
    const dur = Number.isFinite(el.duration) ? el.duration * 1000 : get().durationMs
    const target = Math.max(0, Math.min(ms, Math.max(0, dur - 250)))
    el.currentTime = target / 1000
    set({ positionMs: target })
    if (this.prepared && dur - target > 30000) {
      // seeking away from the end: release the preloaded deck
      e.unload(e.standby)
      this.prepared = null
    }
    this.saveSession(true)
  }

  seekBy(deltaMs: number): void {
    const e = this.engine
    if (!e) return
    this.seek(e.activeElement.currentTime * 1000 + deltaMs)
  }

  /**
   * The user moved the volume: applies smoothly and remembers it for this track — in the current playlist's
   * profile when playing from a playlist, otherwise as the track's own volume. Never touches other playlists.
   */
  setVolume(volume: number, scope: 'auto' | 'track' = 'auto'): void {
    const e = this.engine
    const item = currentItem()
    const v = Math.min(1, Math.max(0, volume))
    if (!e || !item) return
    e.setDeckVolume(e.active, v, 0.06)
    const source: VolumeSource = scope === 'auto' && item.playlistId != null ? 'playlist' : 'track'
    set({ volume: v, volumeSource: source })
    if (this.volumeSaveTimer !== null) window.clearTimeout(this.volumeSaveTimer)
    this.volumeSaveTimer = window.setTimeout(() => {
      this.volumeSaveTimer = null
      if (source === 'playlist' && item.playlistId != null) {
        const pid = item.playlistId
        usePlaylists.setState((st) => {
          const profiles = new Map(st.profiles)
          profiles.set(pid, { ...(profiles.get(pid) ?? {}), [item.trackId]: v })
          return { profiles }
        })
        void invoke('volumes.setPlaylistTrack', pid, item.trackId, v).catch((err) => toast(errorMessage(err), 'error'))
      } else {
        void invoke('volumes.setTrack', [item.trackId], v).catch((err) => toast(errorMessage(err), 'error'))
      }
    }, 350)
  }

  adjustVolume(delta: number): void {
    if (currentItem()) this.setVolume(get().volume + delta)
  }

  /** Forget the stored volume for the current context and fall back (playlist → track → default). */
  async resetVolume(scope: 'playlist' | 'track'): Promise<void> {
    const item = currentItem()
    if (!item) return
    if (scope === 'playlist' && item.playlistId != null) {
      const pid = item.playlistId
      usePlaylists.setState((st) => {
        const profiles = new Map(st.profiles)
        const copy = { ...(profiles.get(pid) ?? {}) }
        delete copy[item.trackId]
        profiles.set(pid, copy)
        return { profiles }
      })
      await invoke('volumes.setPlaylistTrack', pid, item.trackId, null)
    } else {
      await invoke('volumes.setTrack', [item.trackId], null)
    }
    this.refreshLevels(0.4)
  }

  toggleMute(): void {
    const e = this.engine
    if (!e) return
    const muted = !get().muted
    set({ muted })
    e.setMasterGain(muted ? 0 : 1, 0.05)
  }

  toggleShuffle(): void {
    const s = get()
    const current = currentItem()
    const shuffle = !s.shuffle
    let queue: QueueItem[]
    if (shuffle) {
      const head = s.queue.slice(0, s.index + 1)
      queue = [...head, ...shuffleArray(s.queue.slice(s.index + 1))]
    } else {
      // Restore the original order, keeping hand-queued items right after the current track.
      const manual = s.queue.slice(s.index + 1).filter((q) => q.manual)
      const ordered = s.queue.filter((q) => !q.manual || q.uid === current?.uid).sort((a, b) => a.order - b.order)
      const ci = current ? ordered.findIndex((q) => q.uid === current.uid) : -1
      queue = ci >= 0 ? [...ordered.slice(0, ci + 1), ...manual, ...ordered.slice(ci + 1)] : [...ordered, ...manual]
    }
    const index = current ? queue.findIndex((q) => q.uid === current.uid) : -1
    this.prepared = null
    if (this.engine && !this.transitioning) this.engine.unload(this.engine.standby)
    set({ shuffle, queue, index })
    this.saveSession(true)
  }

  cycleRepeat(): void {
    const order: RepeatMode[] = ['off', 'all', 'one']
    const repeat = order[(order.indexOf(get().repeat) + 1) % order.length]
    set({ repeat })
    this.saveSession(true)
  }

  setRepeat(repeat: RepeatMode): void {
    set({ repeat })
    this.saveSession(true)
  }

  async toggleFavoriteCurrent(): Promise<void> {
    const tr = currentTrack()
    if (tr) await invoke('library.setFavorite', [tr.id], !tr.favorite)
  }

  setVideoVisible(videoVisible: boolean): void {
    set({ videoVisible })
  }

  async saveQueueAsPlaylist(name: string): Promise<void> {
    const ids = get().queue.map((q) => q.trackId)
    if (!ids.length) return
    await invoke('playlists.create', { name, trackIds: ids })
    toast(t('Saved the queue as “{name}”', { name }), 'success')
  }

  setSleepTimer(timer: SleepTimer): void {
    const e = this.engine
    if (this.sleepFading && e) {
      e.setMasterGain(get().muted ? 0 : 1, 0.3)
      this.sleepFading = false
    }
    set({ sleep: timer })
    if (timer.mode === 'time') toast(t('Sleep timer set for {n} min', { n: timer.minutes }))
    else if (timer.mode === 'track') toast(t('Playback will pause after this track'))
  }

  private checkSleep(): void {
    const s = get()
    const e = this.engine
    if (s.sleep.mode !== 'time' || !e) return
    const remaining = s.sleep.endsAt - Date.now()
    if (remaining <= 15000 && !this.sleepFading && s.playing) {
      this.sleepFading = true
      e.setMasterGain(0, Math.max(0.5, remaining / 1000))
    }
    if (remaining <= 0) {
      this.sleepFading = false
      set({ sleep: { mode: 'off' } })
      void this.pause().then(() => e.setMasterGain(get().muted ? 0 : 1, 0))
      toast(t('Sleep timer: playback paused.'))
    }
  }

  command(cmd: PlayerCommand): void {
    switch (cmd.type) {
      case 'toggle':
        void this.toggle()
        break
      case 'play':
        void this.play()
        break
      case 'pause':
        void this.pause()
        break
      case 'next':
        void this.next()
        break
      case 'previous':
        void this.previous()
        break
      case 'stop':
        void this.pause().then(() => this.seek(0))
        break
      case 'seek':
        this.seek(cmd.positionMs)
        break
      case 'seekBy':
        this.seekBy(cmd.deltaMs)
        break
      case 'volumeBy':
        this.adjustVolume(cmd.delta)
        break
      case 'setVolume':
        this.setVolume(cmd.volume)
        break
      case 'toggleShuffle':
        this.toggleShuffle()
        break
      case 'cycleRepeat':
        this.cycleRepeat()
        break
      case 'toggleFavorite':
        void this.toggleFavoriteCurrent()
        break
      case 'openFiles':
        this.openFiles(cmd.paths)
        break
    }
  }

  private openFiles(paths: string[]): void {
    const byId = useLibrary.getState().byId
    const lower = new Set(paths.map((p) => p.toLowerCase().replace(/\//g, '\\')))
    const ids = [...byId.values()].filter((t) => lower.has(t.path.toLowerCase())).map((t) => t.id)
    if (ids.length) void this.playTracks(ids, 0, { type: 'external', id: null, label: t('Opened files') })
  }

  /* ───────── session persistence ───────── */

  private sessionData(): SavedSession {
    const s = get()
    const remember = useSettingsStore.getState().settings?.playback.rememberPosition ?? true
    const pos = this.engine ? this.engine.activeElement.currentTime * 1000 : s.positionMs
    return {
      items: s.queue,
      index: s.index,
      positionMs: remember ? Math.round(pos) : 0,
      shuffle: s.shuffle,
      repeat: s.repeat,
      context: s.context,
      savedAt: Date.now()
    }
  }

  saveSession(force: boolean): void {
    const now = performance.now()
    if (!force && now - this.lastSave < 5000) return
    this.lastSave = now
    void invoke('state.saveSession', this.sessionData()).catch(() => undefined)
  }

  private saveSessionSync(): void {
    try {
      this.tracker.flushSync()
      window.resona.saveSessionSync(this.sessionData())
    } catch {
      /* closing anyway */
    }
  }

  private async restoreSession(s: Settings): Promise<void> {
    const saved = await invoke('state.getSession').catch(() => null)
    if (!saved || !Array.isArray(saved.items) || !saved.items.length) return
    const byId = useLibrary.getState().byId
    const items = saved.items.filter((q) => byId.has(q.trackId))
    if (!items.length) return
    const current = saved.items[saved.index]
    let index = current ? items.findIndex((q) => q.uid === current.uid) : 0
    if (index < 0) index = 0
    set({ queue: items, index, shuffle: saved.shuffle, repeat: saved.repeat, context: saved.context })
    await this.startItem(index, {
      autoplay: s.general.autoplayOnStartup,
      startMs: s.playback.rememberPosition && current && items[index]?.uid === current.uid ? saved.positionMs : 0,
      reason: 'restore'
    })
  }

  /* ───────── media session / mini player ───────── */

  private installMediaSession(): void {
    if (!('mediaSession' in navigator)) return
    const ms = navigator.mediaSession
    const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      ['play', () => void this.play()],
      ['pause', () => void this.pause()],
      ['previoustrack', () => void this.previous()],
      ['nexttrack', () => void this.next()],
      ['stop', () => void this.pause()],
      ['seekbackward', (d) => this.seekBy(-(d.seekOffset ?? 10) * 1000)],
      ['seekforward', (d) => this.seekBy((d.seekOffset ?? 10) * 1000)],
      ['seekto', (d) => d.seekTime !== undefined && this.seek(d.seekTime * 1000)]
    ]
    for (const [action, fn] of handlers) {
      try {
        ms.setActionHandler(action, fn)
      } catch {
        /* unsupported action */
      }
    }
  }

  private updateMediaSession(track: Track): void {
    if (!('mediaSession' in navigator)) return
    const art = artUrl(track.artworkId, 'lg')
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: track.album,
      artwork: art ? [{ src: art, sizes: '1000x1000', type: 'image/jpeg' }] : []
    })
  }

  private sendSnapshot(force: boolean): void {
    const now = performance.now()
    const s = get()
    const tr = currentTrack()
    const key = `${tr?.id}|${s.playing}|${tr?.favorite}|${s.shuffle}|${s.repeat}|${s.index}|${s.queue.length}|${s.volume}`
    if (!force && key === this.lastSnapshotKey && now - this.lastSnapshotAt < 1000) return
    if (!force && now - this.lastSnapshotAt < 250) return
    this.lastSnapshotKey = key
    this.lastSnapshotAt = now
    const snapshot: PlayerSnapshot = {
      track: tr
        ? { id: tr.id, title: tr.title, artist: tr.artist, album: tr.album, artworkId: tr.artworkId, durationMs: s.durationMs || tr.durationMs, favorite: tr.favorite }
        : null,
      playing: s.playing,
      positionMs: this.engine ? this.engine.activeElement.currentTime * 1000 : s.positionMs,
      volume: s.volume,
      volumeSource: s.volumeSource,
      shuffle: s.shuffle,
      repeat: s.repeat,
      hasNext: this.nextIndex(true) !== null,
      hasPrevious: s.index > 0
    }
    window.resona.send('player.snapshot', snapshot)
    if ('mediaSession' in navigator && this.engine && Number.isFinite(this.engine.activeElement.duration)) {
      try {
        navigator.mediaSession.setPositionState({
          duration: this.engine.activeElement.duration,
          playbackRate: this.engine.activeElement.playbackRate || 1,
          position: Math.min(this.engine.activeElement.currentTime, this.engine.activeElement.duration)
        })
      } catch {
        /* ignore */
      }
    }
  }
}

function shuffleArray<T>(arr: T[]): T[] {
  const out = [...arr]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

export const player = new PlayerController()
