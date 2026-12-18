import { useEffect, useState, type ReactNode } from 'react'
import { player, usePlayer } from '../audio/player'
import { Dialog } from '../components/overlays'
import { formatTime } from '../lib/format'
import { t } from '../i18n'

const PRESETS = [10, 15, 30, 45, 60, 90, 120]

export function SleepTimerDialog({ onClose }: { onClose: () => void }): ReactNode {
  const sleep = usePlayer((s) => s.sleep)
  const [now, setNow] = useState(Date.now())
  const [custom, setCustom] = useState('')
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])

  const setMinutes = (minutes: number) => {
    player.setSleepTimer({ mode: 'time', minutes, endsAt: Date.now() + minutes * 60000 })
    onClose()
  }

  return (
    <Dialog title={t('Sleep timer')} icon="moon" onClose={onClose}>
      {sleep.mode !== 'off' && (
        <div className="sleep-status">
          <span>
            {sleep.mode === 'time'
              ? t('Playback fades out and pauses in {time}', { time: formatTime(Math.max(0, sleep.endsAt - now)) })
              : t('Playback pauses when this track ends')}
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              player.setSleepTimer({ mode: 'off' })
              onClose()
            }}
          >
            {t('Turn off')}
          </button>
        </div>
      )}
      <div className="sleep-grid">
        {PRESETS.map((m) => (
          <button key={m} type="button" className="btn" onClick={() => setMinutes(m)}>
            {m < 60 ? t('{n} min', { n: m }) : m % 60 === 0 ? t('{n} h', { n: m / 60 }) : t('{h} h {m} min', { h: Math.floor(m / 60), m: m % 60 })}
          </button>
        ))}
        <button
          type="button"
          className="btn"
          onClick={() => {
            player.setSleepTimer({ mode: 'track' })
            onClose()
          }}
        >
          {t('End of track')}
        </button>
      </div>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault()
          const m = Number.parseInt(custom, 10)
          if (m > 0 && m <= 24 * 60) setMinutes(m)
        }}
      >
        <input
          className="input num"
          style={{ width: 120 }}
          inputMode="numeric"
          placeholder={t('Minutes')}
          value={custom}
          onChange={(e) => setCustom(e.target.value.replace(/[^\d]/g, '').slice(0, 4))}
        />
        <button type="submit" className="btn" disabled={!custom}>
          {t('Set')}
        </button>
      </form>
      <p className="field-hint">{t('The volume fades out over the last 15 seconds so the music doesn’t stop abruptly.')}</p>
    </Dialog>
  )
}
