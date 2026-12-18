/* Resona DSP — AudioWorklet processors.
 *
 * resona-compressor  Feed-forward, stereo-linked, log-domain compressor with an RMS detector,
 *                    soft knee and program-independent attack/release smoothing
 *                    (Giannoulis, Massberg & Reiss, "Digital Dynamic Range Compressor Design", JAES 2012).
 *
 * resona-limiter     Look-ahead true-peak limiter. Inter-sample peaks are estimated with a windowed-sinc
 *                    polyphase interpolator (2x or 4x, per ITU-R BS.1770-4 Annex 2). The required gain is
 *                    peak-held over the look-ahead window and box-filtered over the same window, which
 *                    guarantees the gain has fully settled when a peak reaches the output. Release is
 *                    exponential. A final sample-peak guard makes overshoot impossible.
 *
 * Both run on the audio rendering thread; they allocate nothing inside process().
 */

const dbToLin = (db) => Math.pow(10, db / 20)

class ResonaCompressor extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this.cfg = { enabled: false, threshold: -12, ratio: 2.5, knee: 8, attack: 0.012, release: 0.25, makeup: 0 }
    this.meanSquare = 0
    this.grDb = 0
    this.blockCounter = 0
    this.meterMin = 0
    this.port.onmessage = (e) => this.configure(e.data)
    this.configure((options && options.processorOptions) || {})
  }

  configure(c) {
    if (c && typeof c === 'object') {
      for (const k of Object.keys(this.cfg)) if (k in c && c[k] !== undefined) this.cfg[k] = c[k]
    }
    const fs = sampleRate
    this.detCoef = Math.exp(-1 / (0.01 * fs)) // 10 ms RMS window
    this.attCoef = Math.exp(-1 / (Math.max(0.0005, this.cfg.attack) * fs))
    this.relCoef = Math.exp(-1 / (Math.max(0.005, this.cfg.release) * fs))
    this.makeupLin = dbToLin(this.cfg.makeup)
    this.slope = 1 / Math.max(1, this.cfg.ratio) - 1
  }

  /** Static gain curve: input level (dB) → gain change (dB, ≤ 0). */
  curve(x) {
    const over = x - this.cfg.threshold
    const w = this.cfg.knee
    if (2 * over < -w) return 0
    if (w > 0 && 2 * Math.abs(over) <= w) {
      const t = over + w / 2
      return (this.slope * t * t) / (2 * w)
    }
    return this.slope * over
  }

  process(inputs, outputs) {
    const input = inputs[0]
    const output = outputs[0]
    const n = output[0].length
    if (!input || input.length === 0) {
      for (let c = 0; c < output.length; c++) output[c].fill(0)
      return true
    }
    const inCh = input.length
    if (!this.cfg.enabled) {
      for (let c = 0; c < output.length; c++) output[c].set(input[c < inCh ? c : inCh - 1])
      this.grDb = 0
      this.meanSquare = 0
      return true
    }
    let blockMin = 0
    for (let i = 0; i < n; i++) {
      let sq = 0
      for (let c = 0; c < inCh; c++) {
        const s = input[c][i]
        const v = s * s
        if (v > sq) sq = v
      }
      this.meanSquare = this.detCoef * this.meanSquare + (1 - this.detCoef) * sq
      const level = 10 * Math.log10(this.meanSquare + 1e-12)
      const target = this.curve(level)
      const coef = target < this.grDb ? this.attCoef : this.relCoef
      this.grDb = coef * this.grDb + (1 - coef) * target
      if (this.grDb < blockMin) blockMin = this.grDb
      const g = Math.pow(10, this.grDb / 20) * this.makeupLin
      for (let c = 0; c < output.length; c++) output[c][i] = input[c < inCh ? c : inCh - 1][i] * g
    }
    if (blockMin < this.meterMin) this.meterMin = blockMin
    if (++this.blockCounter >= 16) {
      this.port.postMessage({ type: 'meter', gr: this.meterMin })
      this.blockCounter = 0
      this.meterMin = 0
    }
    return true
  }
}

const TAPS = 12 // taps per polyphase branch
const HALF = TAPS / 2

function designInterpolator(factor) {
  // coef[p][j] estimates x(n - HALF + p/factor) from x[n - j], j = 0..TAPS-1 (Hann-windowed sinc).
  const phases = []
  for (let p = 1; p < factor; p++) {
    const f = p / factor
    const row = new Float64Array(TAPS)
    let sum = 0
    for (let j = 0; j < TAPS; j++) {
      const t = HALF - j - f // distance from the interpolation point to sample n - j, in samples
      const sinc = t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t)
      const win = Math.abs(t) < HALF + 1 ? 0.5 * (1 + Math.cos((Math.PI * t) / (HALF + 1))) : 0
      row[j] = sinc * win
      sum += row[j]
    }
    for (let j = 0; j < TAPS; j++) row[j] /= sum
    phases.push(row)
  }
  return phases
}

class ResonaLimiter extends AudioWorkletProcessor {
  constructor(options) {
    super()
    const o = (options && options.processorOptions) || {}
    this.enabled = o.enabled !== false
    this.ceiling = dbToLin(typeof o.ceilingDb === 'number' ? o.ceilingDb : -1)
    this.release = typeof o.releaseMs === 'number' ? o.releaseMs / 1000 : 0.1
    this.factor = o.oversampling === 2 ? 2 : 4
    this.phases = designInterpolator(this.factor)
    this.L = Math.max(16, Math.round(0.005 * sampleRate)) // 5 ms look-ahead
    this.channels = 2
    // Per channel ring buffer large enough for FIR history + detection delay + look-ahead delay.
    this.size = 1
    while (this.size < TAPS + HALF + this.L + 4) this.size <<= 1
    this.mask = this.size - 1
    this.buf = [new Float32Array(this.size), new Float32Array(this.size)]
    this.w = 0 // write index (next sample n)
    // Peak hold (monotonic deque of minima) over L+1 requirement values.
    this.dqVal = new Float64Array(this.L + 2)
    this.dqIdx = new Float64Array(this.L + 2)
    this.dqHead = 0
    this.dqLen = 0
    // Box filter over L+1 envelope values.
    this.boxBuf = new Float64Array(this.L + 1).fill(1)
    this.boxPos = 0
    this.boxSum = this.L + 1
    this.env = 1
    this.prevInterval = 0
    this.s = 0 // requirement sample counter
    this.relCoef = Math.exp(-1 / (Math.max(0.005, this.release) * sampleRate))
    this.blockCounter = 0
    this.meterMin = 1
    this.port.onmessage = (e) => {
      const d = e.data || {}
      if (typeof d.enabled === 'boolean') this.enabled = d.enabled
      if (typeof d.ceilingDb === 'number') this.ceiling = dbToLin(Math.min(0, d.ceilingDb))
      if (typeof d.releaseMs === 'number') {
        this.release = d.releaseMs / 1000
        this.relCoef = Math.exp(-1 / (Math.max(0.005, this.release) * sampleRate))
      }
    }
  }

  pushMin(value) {
    const cap = this.L + 2
    // drop larger-or-equal values from the back
    while (this.dqLen > 0) {
      const back = (this.dqHead + this.dqLen - 1) % cap
      if (this.dqVal[back] >= value) this.dqLen--
      else break
    }
    const pos = (this.dqHead + this.dqLen) % cap
    this.dqVal[pos] = value
    this.dqIdx[pos] = this.s
    this.dqLen++
    // drop values that left the window [s - L, s]
    while (this.dqLen > 0 && this.dqIdx[this.dqHead] < this.s - this.L) {
      this.dqHead = (this.dqHead + 1) % cap
      this.dqLen--
    }
    return this.dqVal[this.dqHead]
  }

  process(inputs, outputs) {
    const input = inputs[0]
    const output = outputs[0]
    const n = output[0].length
    const outCh = output.length
    if (!input || input.length === 0) {
      for (let c = 0; c < outCh; c++) output[c].fill(0)
      return true
    }
    const inCh = input.length
    if (!this.enabled) {
      for (let c = 0; c < outCh; c++) output[c].set(input[c < inCh ? c : inCh - 1])
      return true
    }
    const mask = this.mask
    const L = this.L
    const phases = this.phases
    const ceiling = this.ceiling
    let blockMin = 1
    for (let i = 0; i < n; i++) {
      const w = this.w
      // 1. write the new sample
      for (let c = 0; c < 2; c++) this.buf[c][w & mask] = input[c < inCh ? c : inCh - 1][i]
      // 2. true-peak estimate of the interval [n-HALF, n-HALF+1]
      let interval = 0
      for (let c = 0; c < 2; c++) {
        const b = this.buf[c]
        const a0 = Math.abs(b[(w - HALF) & mask])
        const a1 = Math.abs(b[(w - HALF + 1) & mask])
        let pk = a0 > a1 ? a0 : a1
        for (let p = 0; p < phases.length; p++) {
          const row = phases[p]
          let acc = 0
          for (let j = 0; j < TAPS; j++) acc += b[(w - j) & mask] * row[j]
          const v = acc < 0 ? -acc : acc
          if (v > pk) pk = v
        }
        if (pk > interval) interval = pk
      }
      // A sample's requirement covers both intervals it borders.
      const samplePeak = interval > this.prevInterval ? interval : this.prevInterval
      this.prevInterval = interval
      const req = samplePeak > ceiling ? ceiling / samplePeak : 1
      // 3. look-ahead hold + exponential release + box smoothing
      const hold = this.pushMin(req)
      this.env = hold < this.env ? hold : this.relCoef * this.env + (1 - this.relCoef) * hold
      if (this.env > hold) this.env = hold
      this.boxSum += this.env - this.boxBuf[this.boxPos]
      this.boxBuf[this.boxPos] = this.env
      this.boxPos = this.boxPos + 1 > L ? 0 : this.boxPos + 1
      const gain = this.boxSum / (L + 1)
      if (gain < blockMin) blockMin = gain
      // 4. output the sample that is HALF + L samples old
      const r = (w - HALF - L) & mask
      for (let c = 0; c < outCh; c++) {
        let y = this.buf[c < 2 ? c : 1][r] * gain
        if (y > ceiling) y = ceiling
        else if (y < -ceiling) y = -ceiling
        output[c][i] = y
      }
      this.w = (w + 1) & 0x3fffffff
      this.s++
    }
    if (blockMin < this.meterMin) this.meterMin = blockMin
    if (++this.blockCounter >= 16) {
      this.port.postMessage({ type: 'meter', gr: 20 * Math.log10(Math.max(this.meterMin, 1e-6)) })
      this.blockCounter = 0
      this.meterMin = 1
    }
    return true
  }
}

registerProcessor('resona-compressor', ResonaCompressor)
registerProcessor('resona-limiter', ResonaLimiter)
