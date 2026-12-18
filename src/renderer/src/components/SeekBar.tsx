/**
 * Seek bar drawn from the track's measured loudness contour (100 ms momentary loudness, 200 points).
 * Falls back to a plain line until the track has been analysed.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { player, usePlayer } from '../audio/player'
import { invoke, on } from '../lib/api'
import { formatTime } from '../lib/format'
import { useSettings } from '../state/settings'
import { t } from '../i18n'

function decodeContour(b64: string | null): Uint8Array | null {
  if (!b64) return null
  try {
    const bin = atob(b64)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out.length ? out : null
  } catch {
    return null
  }
}

function cssVar(el: Element, name: string): string {
  return getComputedStyle(el).getPropertyValue(name).trim()
}

export function SeekBar({ trackId, hasContour, durationMs }: { trackId: number | null; hasContour: boolean; durationMs: number }): ReactNode {
  const settings = useSettings()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const [contour, setContour] = useState<Uint8Array | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  const [drag, setDrag] = useState<number | null>(null)
  const positionMs = usePlayer((s) => s.positionMs)
  const playing = usePlayer((s) => s.playing)
  const dur = durationMs || 0
  const colors = useRef({ played: '', rest: '', line: '' })

  useEffect(() => {
    let alive = true
    setContour(null)
    if (trackId === null) return
    const load = () =>
      invoke('library.getContour', trackId)
        .then((c) => alive && setContour(decodeContour(c)))
        .catch(() => undefined)
    if (hasContour) void load()
    const off = on('library.contourReady', (e) => {
      if (e.trackId === trackId) void load()
    })
    return () => {
      alive = false
      off()
    }
  }, [trackId, hasContour])

  // Read theme colours whenever theme/accent changes.
  useEffect(() => {
    const root = document.documentElement
    colors.current = { played: cssVar(root, '--accent'), rest: cssVar(root, '--text-4'), line: cssVar(root, '--line-strong') }
  }, [settings.interface.theme, settings.interface.accent])

  const draw = useCallback(
    (posMs: number) => {
      const canvas = canvasRef.current
      if (!canvas) return
      const dpr = window.devicePixelRatio || 1
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      if (!w || !h) return
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      const frac = dur > 0 ? Math.min(1, Math.max(0, posMs / dur)) : 0
      const px = frac * w
      const { played, rest, line } = colors.current
      if (contour && contour.length > 1) {
        const n = contour.length
        const step = w / n
        const barW = Math.max(1, step - (step > 3 ? 1 : 0.5))
        for (let i = 0; i < n; i++) {
          const x = i * step
          const v = contour[i] / 255
          const bh = Math.max(2, Math.round(v * v * (h - 2)))
          ctx.fillStyle = x + barW / 2 <= px ? played : rest
          ctx.globalAlpha = x + barW / 2 <= px ? 0.95 : 0.55
          ctx.fillRect(x, h - bh, barW, bh)
        }
        ctx.globalAlpha = 1
      } else {
        const y = h - 2
        ctx.fillStyle = line
        ctx.fillRect(0, y, w, 2)
        ctx.fillStyle = played
        ctx.fillRect(0, y, px, 2)
      }
      // Playhead
      if (dur > 0) {
        ctx.fillStyle = played
        ctx.fillRect(Math.max(0, Math.min(w - 2, px - 1)), 0, 2, h)
      }
    },
    [contour, dur]
  )

  // Smooth animation while playing; redraw on discrete changes otherwise.
  useEffect(() => {
    if (drag !== null) {
      draw(drag)
      return
    }
    if (!playing) {
      draw(positionMs)
      return
    }
    let raf = 0
    const tick = () => {
      const el = player.engine?.activeElement
      draw(el && Number.isFinite(el.currentTime) ? el.currentTime * 1000 : usePlayer.getState().positionMs)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [draw, playing, positionMs, drag])

  useEffect(() => {
    const ro = new ResizeObserver(() => draw(drag ?? usePlayer.getState().positionMs))
    if (wrapRef.current) ro.observe(wrapRef.current)
    return () => ro.disconnect()
  }, [draw, drag])

  const posFromEvent = (e: React.PointerEvent) => {
    const r = wrapRef.current!.getBoundingClientRect()
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * dur
  }

  const disabled = trackId === null || dur <= 0
  const shown = drag ?? positionMs

  return (
    <div className={`seek ${disabled ? 'disabled' : ''}`}>
      <span className="seek-time num">{formatTime(shown)}</span>
      <div
        ref={wrapRef}
        className="seek-track"
        role="slider"
        aria-label={t('Seek')}
        aria-valuemin={0}
        aria-valuemax={Math.round(dur / 1000)}
        aria-valuenow={Math.round(shown / 1000)}
        aria-valuetext={formatTime(shown)}
        tabIndex={disabled ? -1 : 0}
        onPointerDown={(e) => {
          if (disabled || e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          setDrag(posFromEvent(e))
        }}
        onPointerMove={(e) => {
          if (disabled) return
          const p = posFromEvent(e)
          setHover(p)
          if (drag !== null) setDrag(p)
        }}
        onPointerUp={(e) => {
          if (drag === null) return
          player.seek(posFromEvent(e))
          setDrag(null)
        }}
        onPointerCancel={() => setDrag(null)}
        onPointerLeave={() => setHover(null)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') {
            e.preventDefault()
            player.seekBy(5000)
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault()
            player.seekBy(-5000)
          }
        }}
      >
        <canvas ref={canvasRef} />
        {hover !== null && !disabled && (
          <span className="seek-hover num" style={{ left: `${(hover / dur) * 100}%` }}>
            {formatTime(hover)}
          </span>
        )}
      </div>
      <span className="seek-time num right">{dur > 0 ? formatTime(dur) : '–:––'}</span>
    </div>
  )
}
