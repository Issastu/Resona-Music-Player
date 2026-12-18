// Numerical verification of the AudioWorklet DSP (runs the real worklet code in a VM sandbox).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const FS = 48000
const source = readFileSync(new URL('../src/renderer/public/worklets/resona-dsp.js', import.meta.url), 'utf8')

function loadProcessors() {
  const registry = {}
  class AudioWorkletProcessor {
    constructor() {
      this.port = { onmessage: null, postMessage: () => {} }
    }
  }
  const ctx = vm.createContext({
    AudioWorkletProcessor,
    sampleRate: FS,
    registerProcessor: (name, cls) => (registry[name] = cls),
    Math,
    Float32Array,
    Float64Array
  })
  vm.runInContext(source, ctx)
  return registry
}

/** Run a stereo signal through a processor in 128-frame blocks. */
function run(proc, left, right) {
  const n = left.length
  const outL = new Float32Array(n)
  const outR = new Float32Array(n)
  for (let i = 0; i < n; i += 128) {
    const len = Math.min(128, n - i)
    const inBlock = [left.slice(i, i + len), right.slice(i, i + len)]
    const outBlock = [new Float32Array(len), new Float32Array(len)]
    proc.process([inBlock], [outBlock])
    outL.set(outBlock[0], i)
    outR.set(outBlock[1], i)
  }
  return [outL, outR]
}

/** Reference true peak: 16x oversampling with a long windowed sinc (much finer than the limiter's detector). */
function truePeak(x, from = 0) {
  const OS = 16
  const HALF = 32
  let peak = 0
  for (let n = from + HALF; n < x.length - HALF; n++) {
    for (let p = 0; p < OS; p++) {
      const f = p / OS
      let acc = 0
      for (let k = -HALF + 1; k <= HALF; k++) {
        const t = k - f
        const sinc = t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t)
        const w = 0.5 * (1 + Math.cos((Math.PI * t) / (HALF + 1)))
        acc += x[n - k] * sinc * w
      }
      peak = Math.max(peak, Math.abs(acc))
    }
  }
  return peak
}

const db = (x) => 20 * Math.log10(x)

function sine(freq, amp, seconds, phase = 0) {
  const n = Math.round(FS * seconds)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / FS + phase)
  return out
}

const { 'resona-limiter': Limiter, 'resona-compressor': Compressor } = loadProcessors()

test('limiter holds a +6 dBFS sine under a −1 dBTP ceiling', () => {
  const lim = new Limiter({ processorOptions: { ceilingDb: -1, releaseMs: 100, oversampling: 4 } })
  const x = sine(997, 2.0, 0.5)
  const [l] = run(lim, x, x)
  const tp = truePeak(l, 2400)
  assert.ok(db(tp) <= -1 + 0.15, `true peak ${db(tp).toFixed(3)} dBTP exceeds ceiling`)
  assert.ok(db(tp) > -1.6, `limiter over-attenuates: ${db(tp).toFixed(3)} dBTP`)
})

test('limiter catches inter-sample peaks that sample-peak limiters miss', () => {
  // fs/4 sine at 45° phase: every sample is ±0.707 (−3 dBFS) but the waveform peaks at 0 dBFS.
  const lim = new Limiter({ processorOptions: { ceilingDb: -1, releaseMs: 100, oversampling: 4 } })
  const x = sine(FS / 4, 1.0, 0.25, Math.PI / 4)
  let samplePeak = 0
  for (const v of x) samplePeak = Math.max(samplePeak, Math.abs(v))
  assert.ok(db(samplePeak) < -1, 'test signal sample peaks must be below the ceiling')
  assert.ok(db(truePeak(x, 0)) > -0.5, 'test signal must have a real inter-sample peak')
  const [l] = run(lim, x, x)
  const tp = truePeak(l, 2400)
  assert.ok(db(tp) <= -1 + 0.3, `inter-sample peak not controlled: ${db(tp).toFixed(3)} dBTP`)
})

test('limiter is bit-transparent (pure delay) below the ceiling', () => {
  const lim = new Limiter({ processorOptions: { ceilingDb: -1, releaseMs: 100, oversampling: 4 } })
  const x = sine(440, 0.3, 0.2)
  const [l] = run(lim, x, x)
  const delay = 6 + Math.round(0.005 * FS) // HALF + look-ahead
  for (let i = delay + 10; i < x.length; i += 97) {
    assert.ok(Math.abs(l[i] - x[i - delay]) < 1e-6, `sample ${i} altered`)
  }
})

test('limiter never lets a sample through above the ceiling, even on a step', () => {
  const lim = new Limiter({ processorOptions: { ceilingDb: -1, releaseMs: 50, oversampling: 2 } })
  const n = FS / 2
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) x[i] = i < n / 2 ? 0.05 * Math.sin(i / 7) : 3.0 * Math.sin(i / 3)
  const [l, r] = run(lim, x, x)
  const ceiling = Math.pow(10, -1 / 20)
  for (let i = 0; i < n; i++) {
    assert.ok(Math.abs(l[i]) <= ceiling + 1e-6 && Math.abs(r[i]) <= ceiling + 1e-6, `sample ${i} = ${l[i]}`)
  }
})

test('compressor follows its static curve on a steady tone', () => {
  // RMS of a 0 dBFS-peak sine is −3.01 dB. Threshold −20, ratio 4, hard knee → expected GR = (−3.01 + 20)(1/4 − 1) ≈ −12.74 dB.
  const comp = new Compressor({
    processorOptions: { enabled: true, threshold: -20, ratio: 4, knee: 0, attack: 0.005, release: 0.1, makeup: 0 }
  })
  const x = sine(1000, 1.0, 1.0)
  const [l] = run(comp, x, x)
  let peak = 0
  for (let i = FS / 2; i < l.length; i++) peak = Math.max(peak, Math.abs(l[i]))
  const gr = db(peak)
  assert.ok(Math.abs(gr - -12.74) < 0.6, `expected ≈ −12.7 dB of gain reduction, got ${gr.toFixed(2)} dB`)
})

test('compressor below threshold is transparent', () => {
  const comp = new Compressor({
    processorOptions: { enabled: true, threshold: -6, ratio: 4, knee: 4, attack: 0.005, release: 0.1, makeup: 0 }
  })
  const x = sine(1000, 0.1, 0.5) // RMS ≈ −23 dB
  const [l] = run(comp, x, x)
  for (let i = FS / 4; i < l.length; i += 53) assert.ok(Math.abs(l[i] - x[i]) < 1e-6)
})
