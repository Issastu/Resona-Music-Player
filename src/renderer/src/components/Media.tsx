/** Video surface (re-parents the playing deck's <video>) and the spectrum visualizer. */
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { player, usePlayer } from '../audio/player'
import { useSettings } from '../state/settings'
import { deckHolder } from '../audio/engine'

export function VideoSurface({ trackId }: { trackId: number | null }): ReactNode {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const e = player.engine
    const box = ref.current
    if (!e || !box) return
    const attach = () => {
      for (const d of e.decks) if (d.el.parentElement === box && d.el !== e.activeElement) deckHolder().appendChild(d.el)
      if (e.activeElement.parentElement !== box) box.appendChild(e.activeElement)
    }
    attach()
    const off = e.on('deckchange', attach)
    return () => {
      off()
      // Move synchronously back to the holder so the element never leaves the document (which would pause it).
      for (const d of e.decks) if (d.el.parentElement === box) deckHolder().appendChild(d.el)
    }
  }, [trackId])
  return <div ref={ref} className="video-surface" />
}

/** Log-spaced spectrum bars from the engine's analyser. Pauses itself when idle. */
export function Visualizer({ bars = 64, className }: { bars?: number; className?: string }): ReactNode {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const playing = usePlayer((s) => s.playing)
  const settings = useSettings()

  useEffect(() => {
    const canvas = canvasRef.current
    const e = player.engine
    if (!canvas || !e) return
    const analyser = e.analyser
    const data = new Float32Array(analyser.frequencyBinCount)
    const levels = new Float32Array(bars)
    const nyquist = e.ctx.sampleRate / 2
    const edges = Array.from({ length: bars + 1 }, (_, i) => 30 * Math.pow(16000 / 30, i / bars))
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#3AD7EA'
    let raf = 0
    let idleFrames = 0
    const draw = () => {
      const dpr = window.devicePixelRatio || 1
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      if (canvas.width !== Math.round(w * dpr)) canvas.width = Math.round(w * dpr)
      if (canvas.height !== Math.round(h * dpr)) canvas.height = Math.round(h * dpr)
      const ctx = canvas.getContext('2d')!
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      analyser.getFloatFrequencyData(data)
      let energy = 0
      for (let b = 0; b < bars; b++) {
        const lo = Math.max(1, Math.floor((edges[b] / nyquist) * data.length))
        const hi = Math.max(lo + 1, Math.ceil((edges[b + 1] / nyquist) * data.length))
        let peak = -120
        for (let i = lo; i < hi && i < data.length; i++) if (data[i] > peak) peak = data[i]
        const target = Math.max(0, Math.min(1, (peak + 85) / 70))
        levels[b] = target > levels[b] ? levels[b] + (target - levels[b]) * 0.55 : levels[b] * 0.9 + target * 0.1
        energy += levels[b]
      }
      const gap = 2
      const bw = (w - gap * (bars - 1)) / bars
      ctx.fillStyle = accent
      for (let b = 0; b < bars; b++) {
        const bh = Math.max(1.5, levels[b] * h)
        ctx.globalAlpha = 0.35 + levels[b] * 0.65
        ctx.fillRect(b * (bw + gap), h - bh, bw, bh)
      }
      ctx.globalAlpha = 1
      idleFrames = energy < 0.01 ? idleFrames + 1 : 0
      if (idleFrames < 90) raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [bars, playing, settings.interface.accent, settings.interface.theme])

  return <canvas ref={canvasRef} className={`visualizer ${className ?? ''}`} aria-hidden="true" />
}
