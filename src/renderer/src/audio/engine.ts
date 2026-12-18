/**
 * Resona playback engine.
 *
 *   deck A ─┐  <video> → MediaElementSource → norm (2ch downmix, loudness gain) → compressor → volume → fade ─┐
 *   deck B ─┘                                                                                               ├→ master → preamp → 10-band EQ → true-peak limiter → analyser → output
 *
 * Two decks allow sample-accurate-as-possible gapless switching and equal-power crossfades.
 * Loudness normalisation and the compressor are per deck (each track has its own loudness), while the EQ and
 * the true-peak limiter sit on the summed output so nothing — not even a crossfade — can clip.
 */
import { EQ_FREQUENCIES, dbToGain, volumeToGain, type DynamicsConfig } from '@shared/audio'

export type DeckIndex = 0 | 1

export interface EngineEvents {
  timeupdate: () => void
  ended: (deck: DeckIndex) => void
  error: (deck: DeckIndex, message: string) => void
  playstate: () => void
  durationchange: () => void
  deckchange: () => void
  meter: (meter: { compressorDb: number; limiterDb: number }) => void
}

type Listener<K extends keyof EngineEvents> = EngineEvents[K]


/** Hidden container that owns the deck <video> elements while no view shows them. */
export function deckHolder(): HTMLElement {
  let el = document.getElementById('deck-holder')
  if (!el) {
    el = document.createElement('div')
    el.id = 'deck-holder'
    el.className = 'deck-holder'
    el.setAttribute('aria-hidden', 'true')
    document.body.appendChild(el)
  }
  return el
}

class Deck {
  readonly el: HTMLVideoElement
  readonly source: MediaElementAudioSourceNode
  readonly norm: GainNode
  readonly comp: AudioWorkletNode
  readonly vol: GainNode
  readonly fade: GainNode
  trackId: number | null = null
  loadToken = 0
  compGr = 0

  constructor(
    readonly index: DeckIndex,
    ctx: AudioContext,
    out: AudioNode
  ) {
    const el = document.createElement('video')
    el.crossOrigin = 'anonymous'
    el.preload = 'auto'
    el.playsInline = true
    el.controls = false
    el.disableRemotePlayback = true
    el.setAttribute('aria-hidden', 'true')
    el.className = 'deck-video'
    // Media elements must stay in the document (detached video can be throttled); park them in a hidden holder.
    deckHolder().appendChild(el)
    this.el = el
    this.source = ctx.createMediaElementSource(el)
    this.norm = new GainNode(ctx, { gain: 1, channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' })
    this.comp = new AudioWorkletNode(ctx, 'resona-compressor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: { enabled: false }
    })
    this.vol = new GainNode(ctx, { gain: 0 })
    this.fade = new GainNode(ctx, { gain: 0 })
    this.source.connect(this.norm).connect(this.comp).connect(this.vol).connect(this.fade).connect(out)
    this.comp.port.onmessage = (e: MessageEvent<{ type: string; gr: number }>) => {
      if (e.data?.type === 'meter') this.compGr = e.data.gr
    }
  }
}

export class AudioEngine {
  readonly ctx: AudioContext
  readonly decks: [Deck, Deck]
  readonly master: GainNode
  readonly preamp: GainNode
  readonly eq: BiquadFilterNode[]
  readonly limiter: AudioWorkletNode
  readonly analyser: AnalyserNode
  private activeIndex: DeckIndex = 0
  private listeners: { [K in keyof EngineEvents]?: Set<Listener<K>> } = {}
  private limiterGr = 0
  private meterTimer: number
  private dynamics: DynamicsConfig | null = null

  private constructor(ctx: AudioContext, oversampling: 2 | 4) {
    this.ctx = ctx
    this.master = new GainNode(ctx, { gain: 1 })
    this.preamp = new GainNode(ctx, { gain: 1 })
    this.eq = EQ_FREQUENCIES.map(
      (f, i) =>
        new BiquadFilterNode(ctx, {
          type: i === 0 ? 'lowshelf' : i === EQ_FREQUENCIES.length - 1 ? 'highshelf' : 'peaking',
          frequency: f,
          Q: 1.1,
          gain: 0
        })
    )
    this.limiter = new AudioWorkletNode(ctx, 'resona-limiter', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: { enabled: true, ceilingDb: -1, releaseMs: 100, oversampling }
    })
    this.limiter.port.onmessage = (e: MessageEvent<{ type: string; gr: number }>) => {
      if (e.data?.type === 'meter') this.limiterGr = e.data.gr
    }
    this.analyser = new AnalyserNode(ctx, { fftSize: 4096, smoothingTimeConstant: 0.78, minDecibels: -90, maxDecibels: -10 })

    let node: AudioNode = this.master.connect(this.preamp)
    for (const band of this.eq) node = node.connect(band)
    node.connect(this.limiter).connect(this.analyser).connect(ctx.destination)

    this.decks = [new Deck(0, ctx, this.master), new Deck(1, ctx, this.master)]
    for (const deck of this.decks) this.wireDeck(deck)
    this.meterTimer = window.setInterval(() => {
      this.emit('meter', { compressorDb: this.active.compGr, limiterDb: this.limiterGr })
    }, 120)
  }

  static async create(opts: { sampleRate: number | null; oversampling: 2 | 4 }): Promise<AudioEngine> {
    const ctx = new AudioContext({ latencyHint: 'playback', ...(opts.sampleRate ? { sampleRate: opts.sampleRate } : {}) })
    await ctx.audioWorklet.addModule(new URL('worklets/resona-dsp.js', document.baseURI).href)
    return new AudioEngine(ctx, opts.oversampling)
  }

  async dispose(): Promise<void> {
    window.clearInterval(this.meterTimer)
    for (const d of this.decks) {
      d.el.pause()
      d.el.removeAttribute('src')
      d.el.load()
      d.el.remove()
    }
    await this.ctx.close().catch(() => undefined)
  }

  /* ───────────── events ───────────── */

  on<K extends keyof EngineEvents>(event: K, fn: EngineEvents[K]): () => void {
    let set = this.listeners[event] as Set<Listener<K>> | undefined
    if (!set) {
      set = new Set()
      ;(this.listeners as Record<string, Set<unknown>>)[event] = set
    }
    set.add(fn)
    return () => set!.delete(fn)
  }

  private emit<K extends keyof EngineEvents>(event: K, ...args: Parameters<EngineEvents[K]>): void {
    const set = this.listeners[event] as Set<(...a: Parameters<EngineEvents[K]>) => void> | undefined
    if (set) for (const fn of set) fn(...args)
  }

  private wireDeck(deck: Deck): void {
    const isActive = () => deck.index === this.activeIndex
    deck.el.addEventListener('timeupdate', () => isActive() && this.emit('timeupdate'))
    deck.el.addEventListener('durationchange', () => isActive() && this.emit('durationchange'))
    deck.el.addEventListener('ended', () => this.emit('ended', deck.index))
    for (const ev of ['play', 'pause', 'playing', 'waiting', 'stalled', 'canplay', 'seeking', 'seeked']) {
      deck.el.addEventListener(ev, () => isActive() && this.emit('playstate'))
    }
    deck.el.addEventListener('error', () => {
      if (!deck.el.getAttribute('src')) return
      const code = deck.el.error?.code
      const message =
        code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
          ? 'This file format or codec is not supported, or the file is missing.'
          : code === MediaError.MEDIA_ERR_DECODE
            ? 'The file could not be decoded (it may be damaged).'
            : code === MediaError.MEDIA_ERR_NETWORK
              ? 'The file could not be read.'
              : 'Playback failed.'
      this.emit('error', deck.index, message)
    })
  }

  /* ───────────── decks ───────────── */

  get active(): Deck {
    return this.decks[this.activeIndex]
  }

  get standby(): Deck {
    return this.decks[this.activeIndex === 0 ? 1 : 0]
  }

  get activeIndexValue(): DeckIndex {
    return this.activeIndex
  }

  get activeElement(): HTMLVideoElement {
    return this.active.el
  }

  /** Load a URL into a deck and resolve once metadata is available (or reject on error). */
  load(deck: Deck, url: string, trackId: number, startMs: number): Promise<void> {
    const token = ++deck.loadToken
    deck.trackId = trackId
    const el = deck.el
    return new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        el.removeEventListener('loadedmetadata', onMeta)
        el.removeEventListener('error', onError)
      }
      const onMeta = () => {
        cleanup()
        if (token !== deck.loadToken) return reject(new Error('superseded'))
        if (startMs > 0 && Number.isFinite(el.duration)) el.currentTime = Math.min(startMs / 1000, Math.max(0, el.duration - 0.5))
        resolve()
      }
      const onError = () => {
        cleanup()
        reject(new Error('load failed'))
      }
      el.addEventListener('loadedmetadata', onMeta)
      el.addEventListener('error', onError)
      el.src = url
      el.load()
    })
  }

  unload(deck: Deck): void {
    deck.loadToken++
    deck.trackId = null
    deck.el.pause()
    deck.el.removeAttribute('src')
    deck.el.load()
    deck.fade.gain.cancelScheduledValues(this.ctx.currentTime)
    deck.fade.gain.value = 0
  }

  /** Make the standby deck active (after a crossfade or gapless switch). */
  swap(): void {
    this.activeIndex = this.activeIndex === 0 ? 1 : 0
    this.emit('deckchange')
    this.emit('durationchange')
    this.emit('playstate')
  }

  /** Set the deck's loudness-normalisation gain (dB) and user volume (0..1). */
  setDeckLevels(deck: Deck, normDb: number, volume: number, rampSec: number): void {
    const t = this.ctx.currentTime
    const ng = dbToGain(normDb)
    const vg = volumeToGain(volume)
    if (rampSec <= 0) {
      deck.norm.gain.cancelScheduledValues(t)
      deck.norm.gain.setValueAtTime(ng, t)
      deck.vol.gain.cancelScheduledValues(t)
      deck.vol.gain.setValueAtTime(vg, t)
    } else {
      deck.norm.gain.cancelScheduledValues(t)
      deck.norm.gain.setTargetAtTime(ng, t, rampSec / 3)
      deck.vol.gain.cancelScheduledValues(t)
      deck.vol.gain.setTargetAtTime(vg, t, rampSec / 3)
    }
  }

  setDeckVolume(deck: Deck, volume: number, rampSec: number): void {
    const t = this.ctx.currentTime
    deck.vol.gain.cancelScheduledValues(t)
    deck.vol.gain.setTargetAtTime(volumeToGain(volume), t, Math.max(0.005, rampSec / 3))
  }

  setDeckNorm(deck: Deck, normDb: number, rampSec: number): void {
    const t = this.ctx.currentTime
    deck.norm.gain.cancelScheduledValues(t)
    deck.norm.gain.setTargetAtTime(dbToGain(normDb), t, Math.max(0.005, rampSec / 3))
  }

  /** Smoothly fade a deck's fader. Returns when the fade completes. */
  fadeDeck(deck: Deck, to: number, seconds: number): Promise<void> {
    const t = this.ctx.currentTime
    const g = deck.fade.gain
    g.cancelScheduledValues(t)
    g.setValueAtTime(g.value, t)
    if (seconds <= 0) {
      g.setValueAtTime(to, t)
      return Promise.resolve()
    }
    g.linearRampToValueAtTime(to, t + seconds)
    return new Promise((r) => window.setTimeout(r, seconds * 1000 + 20))
  }

  /** Equal-power crossfade from the active deck to the standby deck (which must already be loaded). */
  async crossfade(seconds: number): Promise<void> {
    const from = this.active
    const to = this.standby
    const t = this.ctx.currentTime
    const steps = 64
    const fadeIn = new Float32Array(steps)
    const fadeOut = new Float32Array(steps)
    for (let i = 0; i < steps; i++) {
      const x = i / (steps - 1)
      fadeIn[i] = Math.sin((x * Math.PI) / 2)
      fadeOut[i] = Math.cos((x * Math.PI) / 2) * from.fade.gain.value
    }
    to.fade.gain.cancelScheduledValues(t)
    from.fade.gain.cancelScheduledValues(t)
    to.fade.gain.setValueCurveAtTime(fadeIn, t + 0.02, seconds)
    from.fade.gain.setValueCurveAtTime(fadeOut, t + 0.02, seconds)
    await this.resume()
    await to.el.play()
    this.swap()
    window.setTimeout(() => {
      if (from !== this.active) {
        from.el.pause()
      }
    }, seconds * 1000 + 100)
  }

  /** Gapless switch: start the standby deck immediately and stop the active one. */
  async gaplessSwitch(): Promise<void> {
    const from = this.active
    const to = this.standby
    const t = this.ctx.currentTime
    to.fade.gain.cancelScheduledValues(t)
    to.fade.gain.setValueAtTime(1, t)
    await this.resume()
    await to.el.play()
    this.swap()
    from.el.pause()
    from.fade.gain.cancelScheduledValues(t)
    from.fade.gain.setValueAtTime(0, t)
  }

  async resume(): Promise<void> {
    if (this.ctx.state === 'suspended') await this.ctx.resume().catch(() => undefined)
  }

  /* ───────────── global processing ───────────── */

  setEq(enabled: boolean, bands: number[], preampDb: number): void {
    const t = this.ctx.currentTime
    this.eq.forEach((band, i) => band.gain.setTargetAtTime(enabled ? (bands[i] ?? 0) : 0, t, 0.03))
    this.preamp.gain.setTargetAtTime(enabled ? dbToGain(preampDb) : 1, t, 0.03)
  }

  setDynamics(cfg: DynamicsConfig): void {
    this.dynamics = cfg
    const c = cfg.compressor
    const msg = {
      enabled: c.enabled,
      threshold: cfg.targetLufs + c.thresholdDb,
      ratio: c.ratio,
      knee: c.kneeDb,
      attack: c.attackMs / 1000,
      release: c.releaseMs / 1000,
      makeup: c.makeupDb
    }
    for (const d of this.decks) d.comp.port.postMessage(msg)
    this.limiter.port.postMessage({ enabled: cfg.limiter.enabled, ceilingDb: cfg.limiter.ceilingDbtp, releaseMs: cfg.limiter.releaseMs })
  }

  get dynamicsConfig(): DynamicsConfig | null {
    return this.dynamics
  }

  setMasterGain(gain: number, rampSec: number): void {
    const t = this.ctx.currentTime
    this.master.gain.cancelScheduledValues(t)
    this.master.gain.setValueAtTime(this.master.gain.value, t)
    if (rampSec <= 0) this.master.gain.setValueAtTime(gain, t)
    else this.master.gain.linearRampToValueAtTime(gain, t + rampSec)
  }

  setRate(rate: number, preservePitch: boolean): void {
    for (const d of this.decks) {
      d.el.playbackRate = rate
      d.el.defaultPlaybackRate = rate
      d.el.preservesPitch = preservePitch
    }
  }

  async setSink(deviceId: string): Promise<void> {
    const ctx = this.ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> }
    if (typeof ctx.setSinkId !== 'function') throw new Error('Choosing an output device is not supported here.')
    await ctx.setSinkId(deviceId === 'default' ? '' : deviceId)
  }

  /** Output latency estimate in seconds (used for gapless timing). */
  get latency(): number {
    return (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0)
  }
}
