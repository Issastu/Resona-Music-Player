/** Mini player window: a remote for the main window's player (it never plays audio itself). */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import './styles/tokens.css'
import './styles/base.css'
import './styles/controls.css'
import './styles/mini.css'
import { ACCENTS, type Settings } from '@shared/settings'
import type { PlayerCommand, PlayerSnapshot } from '@shared/types'
import { invoke, on } from './lib/api'
import { artUrl } from './lib/art'
import { formatTime } from './lib/format'
import { setLanguage, t } from './i18n'
import { Icon } from './components/Icon'

const send = (cmd: PlayerCommand) => window.resona.send('player.command', cmd)
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)')

function applyTheme(s: Settings): void {
  const theme = s.interface.theme === 'system' ? (darkQuery.matches ? 'dark' : 'light') : s.interface.theme
  const root = document.documentElement
  root.dataset.theme = theme
  root.dataset.animations = s.interface.animations
  root.style.setProperty('--accent', ACCENTS[s.interface.accent][theme])
}

function Mini(): ReactNode {
  const [snap, setSnap] = useState<PlayerSnapshot | null>(null)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [, force] = useState(0)
  const receivedAt = useRef(performance.now())
  const barRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const offSnap = on('player.snapshot', (s) => {
      receivedAt.current = performance.now()
      setSnap(s)
    })
    const offSettings = on('settings.changed', (s) => setSettings(s))
    void invoke('settings.get').then(setSettings)
    const onScheme = () => setSettings((s) => (s ? { ...s } : s))
    darkQuery.addEventListener('change', onScheme)
    return () => {
      offSnap()
      offSettings()
      darkQuery.removeEventListener('change', onScheme)
    }
  }, [])

  useEffect(() => {
    if (!settings) return
    setLanguage(settings.general.language)
    applyTheme(settings)
    force((n) => n + 1)
  }, [settings])

  // Interpolate the position between snapshots while playing.
  useEffect(() => {
    if (!snap?.playing) return
    const id = window.setInterval(() => force((n) => n + 1), 250)
    return () => window.clearInterval(id)
  }, [snap?.playing])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === ' ') {
        e.preventDefault()
        send({ type: 'toggle' })
      } else if (e.key === 'ArrowRight' && e.ctrlKey) send({ type: 'next' })
      else if (e.key === 'ArrowLeft' && e.ctrlKey) send({ type: 'previous' })
      else if (e.key === 'ArrowUp') send({ type: 'volumeBy', delta: 0.05 })
      else if (e.key === 'ArrowDown') send({ type: 'volumeBy', delta: -0.05 })
      else if (e.key === 'Escape') void invoke('app.setMiniPlayer', false)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])

  const track = snap?.track ?? null
  const duration = track?.durationMs ?? 0
  const pos = snap ? Math.min(duration || Infinity, snap.positionMs + (snap.playing ? performance.now() - receivedAt.current : 0)) : 0
  const pct = duration > 0 ? Math.max(0, Math.min(1, pos / duration)) : 0
  const art = artUrl(track?.artworkId, 'sm')
  const onTop = settings?.interface.miniAlwaysOnTop ?? true

  const seekAt = (clientX: number) => {
    const el = barRef.current
    if (!el || !duration) return
    const r = el.getBoundingClientRect()
    send({ type: 'seek', positionMs: Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * duration })
  }

  return (
    <div className="mini drag-region">
      <div className="mini-art">{art ? <img src={art} alt="" draggable={false} /> : <Icon name="waveform" size={22} />}</div>
      <div className="mini-main">
        <div className="mini-top">
          <div className="mini-text">
            <span className="mini-title ellipsis">{track ? track.title : t('Nothing playing')}</span>
            <span className="mini-artist ellipsis">{track ? track.artist || t('Unknown artist') : 'Resona'}</span>
          </div>
          <div className="mini-window no-drag">
            <button
              type="button"
              className={`icon-btn sm ${onTop ? 'on' : ''}`}
              aria-label={t('Keep on top')}
              title={t('Keep on top')}
              onClick={() => {
                void invoke('settings.update', { interface: { miniAlwaysOnTop: !onTop } })
                void invoke('app.setMiniAlwaysOnTop', !onTop)
              }}
            >
              <Icon name="pin" size={13} />
            </button>
            <button type="button" className="icon-btn sm" aria-label={t('Open Resona')} title={t('Open Resona')} onClick={() => void invoke('app.setMiniPlayer', false)}>
              <Icon name="expand" size={13} />
            </button>
          </div>
        </div>
        <div className="mini-controls no-drag">
          <button type="button" className={`icon-btn sm ${track?.favorite ? 'on' : ''}`} aria-label={t('Favorite')} disabled={!track} onClick={() => send({ type: 'toggleFavorite' })}>
            <Icon name={track?.favorite ? 'heart-filled' : 'heart'} size={14} />
          </button>
          <span className="spacer" />
          <button type="button" className="icon-btn" aria-label={t('Previous')} disabled={!track} onClick={() => send({ type: 'previous' })}>
            <Icon name="previous" size={16} />
          </button>
          <button type="button" className="mini-play" aria-label={snap?.playing ? t('Pause') : t('Play')} disabled={!track} onClick={() => send({ type: 'toggle' })}>
            <Icon name={snap?.playing ? 'pause' : 'play'} size={16} />
          </button>
          <button type="button" className="icon-btn" aria-label={t('Next')} disabled={!snap?.hasNext} onClick={() => send({ type: 'next' })}>
            <Icon name="next" size={16} />
          </button>
          <span className="spacer" />
          <span className="mini-time num">
            {formatTime(pos)} / {formatTime(duration)}
          </span>
        </div>
        <div
          ref={barRef}
          className="mini-seek no-drag"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            seekAt(e.clientX)
          }}
          role="slider"
          aria-label={t('Position')}
          aria-valuemin={0}
          aria-valuemax={Math.round(duration / 1000)}
          aria-valuenow={Math.round(pos / 1000)}
        >
          <div className="mini-seek-fill" style={{ width: `${pct * 100}%` }} />
        </div>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Mini />)
