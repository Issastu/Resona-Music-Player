/**
 * Listening statistics. Every number comes from recorded playback (stats.dashboard) — nothing is estimated.
 * Charts are single-series magnitudes, so they use one hue (the accent) and a sequential ramp for the calendar.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { RankedItem, StatsDashboard } from '@shared/types'
import { player } from '../audio/player'
import { invoke, on } from '../lib/api'
import { formatDuration, formatHours } from '../lib/format'
import { artistKeyOf } from '../state/library'
import { navigate } from '../state/ui'
import { t, locale } from '../i18n'
import { Artwork, Empty, Segmented } from '../components/ui'
import { View, ViewHeader } from './common'

/* ───────── tooltip ───────── */

interface Tip {
  x: number
  y: number
  title: string
  value: string
}

function useTip(): [Tip | null, (e: React.MouseEvent, title: string, value: string) => void, () => void] {
  const [tip, setTip] = useState<Tip | null>(null)
  return [tip, (e, title, value) => setTip({ x: e.clientX, y: e.clientY, title, value }), () => setTip(null)]
}

function TipBox({ tip }: { tip: Tip | null }): ReactNode {
  if (!tip) return null
  return (
    <div className="chart-tip" style={{ left: tip.x + 12, top: tip.y - 40 }}>
      <span className="chart-tip-title">{tip.title}</span>
      <span className="num">{tip.value}</span>
    </div>
  )
}

/* ───────── column chart ───────── */

function Columns({ values, labels, tickEvery = 1, fullLabels, height = 140 }: { values: number[]; labels: string[]; fullLabels?: string[]; tickEvery?: number; height?: number }): ReactNode {
  const [tip, show, hide] = useTip()
  const max = Math.max(...values, 1)
  const n = values.length
  const W = 100 / n
  return (
    <div className="columns" onMouseLeave={hide}>
      <div className="columns-plot" style={{ height }}>
        {[0.5, 1].map((g) => (
          <div key={g} className="columns-grid" style={{ bottom: `${g * 100}%` }} />
        ))}
        {values.map((v, i) => (
          <div
            key={i}
            className="col-hit"
            style={{ left: `${i * W}%`, width: `${W}%` }}
            onMouseMove={(e) => show(e, fullLabels?.[i] ?? labels[i], v > 0 ? formatHours(v) : t('No listening'))}
            role="img"
            aria-label={`${fullLabels?.[i] ?? labels[i]}: ${formatHours(v)}`}
          >
            <div className="col-bar" style={{ height: `${(v / max) * 100}%`, minHeight: v > 0 ? 2 : 0 }} />
          </div>
        ))}
      </div>
      <div className="columns-axis">
        {labels.map((l, i) => (
          <span key={i} style={{ width: `${W}%` }}>
            {i % tickEvery === 0 ? l : ''}
          </span>
        ))}
      </div>
      <TipBox tip={tip} />
    </div>
  )
}

/* ───────── calendar heatmap ───────── */

function Calendar({ days }: { days: { day: string; ms: number }[] }): ReactNode {
  const [tip, show, hide] = useTip()
  const byDay = useMemo(() => new Map(days.map((d) => [d.day, d.ms])), [days])
  const weeks = useMemo(() => {
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    // Start on the Monday 52 weeks before this week's Monday.
    const dow = (today.getDay() + 6) % 7
    const start = new Date(today)
    start.setDate(today.getDate() - dow - 52 * 7)
    const out: { date: Date; key: string }[][] = []
    const cur = new Date(start)
    while (cur <= today) {
      const week: { date: Date; key: string }[] = []
      for (let i = 0; i < 7; i++) {
        const key = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(cur.getDate()).padStart(2, '0')}`
        if (cur <= today) week.push({ date: new Date(cur), key })
        cur.setDate(cur.getDate() + 1)
      }
      out.push(week)
    }
    return out
  }, [])
  // Shade relative to the busiest day (square-root scale, so light days stay visible).
  const max = Math.max(0, ...byDay.values())
  const level = (ms: number) => (ms <= 0 || max <= 0 ? 0 : Math.min(4, Math.max(1, Math.ceil(Math.sqrt(ms / max) * 4))))
  return (
    <div className="calendar" onMouseLeave={hide}>
      <div className="cal-grid">
        {weeks.map((w, wi) => (
          <div key={wi} className="cal-week">
            {w.map((d) => {
              const ms = byDay.get(d.key) ?? 0
              return (
                <div
                  key={d.key}
                  className={`cal-day l${level(ms)}`}
                  onMouseMove={(e) => show(e, d.date.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }), ms ? formatHours(ms) : t('No listening'))}
                />
              )
            })}
          </div>
        ))}
      </div>
      <div className="cal-legend faint">
        {t('Less')}
        {[0, 1, 2, 3, 4].map((l) => (
          <span key={l} className={`cal-day l${l}`} />
        ))}
        {t('More')}
      </div>
      <TipBox tip={tip} />
    </div>
  )
}

/* ───────── ranked list ───────── */

function Ranked({ items, onOpen, metric, round, empty }: { items: RankedItem[]; onOpen?: (it: RankedItem) => void; metric: 'plays' | 'time'; round?: boolean; empty: string }): ReactNode {
  if (!items.length) return <p className="faint">{empty}</p>
  const val = (it: RankedItem) => (metric === 'plays' ? it.plays : it.listenedMs)
  const max = Math.max(...items.map(val), 1)
  return (
    <ol className="ranked">
      {items.slice(0, 10).map((it, i) => (
        <li key={it.key} onClick={() => onOpen?.(it)} className={onOpen ? 'clickable' : ''}>
          <span className="rank num">{i + 1}</span>
          {it.artworkId !== undefined && <Artwork id={it.artworkId ?? null} size={30} round={round} icon={round ? 'artist' : 'album'} />}
          <div className="ranked-main">
            <div className="row" style={{ gap: 6 }}>
              <span className="ellipsis ranked-label">{it.label}</span>
              {it.sublabel && <span className="ellipsis faint">{it.sublabel}</span>}
              <span className="spacer" />
              <span className="num ranked-val">{metric === 'plays' ? t('{n} plays', { n: it.plays }) : formatHours(it.listenedMs)}</span>
            </div>
            <div className="ranked-bar">
              <div style={{ width: `${(val(it) / max) * 100}%` }} />
            </div>
          </div>
        </li>
      ))}
    </ol>
  )
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }): ReactNode {
  return (
    <div className="tile">
      <span className="tile-label">{label}</span>
      <span className="tile-value num">{value}</span>
      {sub && <span className="tile-sub">{sub}</span>}
    </div>
  )
}

const WEEKDAYS = () => [t('Mon'), t('Tue'), t('Wed'), t('Thu'), t('Fri'), t('Sat'), t('Sun')]

export function StatsView(): ReactNode {
  const [data, setData] = useState<StatsDashboard | null>(null)
  const [rankMetric, setRankMetric] = useState<'plays' | 'time'>('time')
  useEffect(() => {
    let alive = true
    let timer: number | null = null
    const load = () => void invoke('stats.dashboard').then((d) => alive && setData(d))
    load()
    const off = on('stats.changed', () => {
      if (timer !== null) return
      timer = window.setTimeout(() => {
        timer = null
        load()
      }, 2000)
    })
    return () => {
      alive = false
      off()
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [])

  const sortRank = (items: RankedItem[]) => [...items].sort((a, b) => (rankMetric === 'plays' ? b.plays - a.plays : b.listenedMs - a.listenedMs))

  if (!data) {
    return (
      <View>
        <ViewHeader title={t('Statistics')} />
        <div className="empty">
          <span className="spinner" />
        </div>
      </View>
    )
  }
  const tot = data.totals
  if (tot.plays === 0 && tot.listenedMs < 1000) {
    return (
      <View>
        <ViewHeader title={t('Statistics')} />
        <Empty icon="stats" title={t('No listening recorded yet')}>
          {t('Statistics are built only from what you actually listen to — paused time and skipped seconds don’t count. Play some music and come back.')}
        </Empty>
      </View>
    )
  }
  const peakHour = data.byHour.indexOf(Math.max(...data.byHour))
  const hourLabel = (h: number) => new Date(2000, 0, 1, h).toLocaleTimeString(locale(), { hour: 'numeric' })
  const months = data.monthly.map((m) => {
    const [y, mo] = m.month.split('-').map(Number)
    return new Date(y, mo - 1, 1)
  })
  return (
    <View>
      <ViewHeader title={t('Statistics')} meta={t('From recorded playback only. Paused time is never counted.')} />
      <div className="view-pad stats">
        <div className="tiles">
          <Tile label={t('Total listening')} value={formatHours(tot.listenedMs)} sub={t('{n} plays', { n: tot.plays.toLocaleString(locale()) })} />
          <Tile label={t('Today')} value={formatHours(data.periods.todayMs)} />
          <Tile label={t('This week')} value={formatHours(data.periods.weekMs)} />
          <Tile label={t('This month')} value={formatHours(data.periods.monthMs)} />
          <Tile label={t('This year')} value={formatHours(data.periods.yearMs)} />
          <Tile
            label={t('Streak')}
            value={data.streak.current === 1 ? t('1 day') : t('{n} days', { n: data.streak.current })}
            sub={data.streak.longest === 1 ? t('Longest: 1 day') : t('Longest: {n} days', { n: data.streak.longest })}
          />
          <Tile label={t('Sessions')} value={tot.sessions.toLocaleString(locale())} sub={t('Average {d}', { d: formatDuration(tot.avgSessionMs) })} />
          <Tile label={t('Library')} value={t('{n} tracks', { n: tot.tracks.toLocaleString(locale()) })} sub={t('{a} artists · {p} playlists', { a: tot.artists.toLocaleString(locale()), p: tot.playlists })} />
        </div>

        <div className="chart-card wide">
          <h3>{t('Listening calendar')}</h3>
          <Calendar days={data.calendar} />
        </div>

        <div className="chart-grid">
          <div className="chart-card">
            <h3>
              {t('By hour of day')}
              <span className="faint"> · {t('most active around {h}', { h: hourLabel(peakHour) })}</span>
            </h3>
            <Columns values={data.byHour} labels={data.byHour.map((_, h) => String(h))} fullLabels={data.byHour.map((_, h) => `${hourLabel(h)} – ${hourLabel((h + 1) % 24)}`)} tickEvery={3} />
          </div>
          <div className="chart-card">
            <h3>{t('By day of week')}</h3>
            <Columns values={data.byWeekday} labels={WEEKDAYS()} />
          </div>
          <div className="chart-card wide">
            <h3>{t('Last 12 months')}</h3>
            <Columns
              values={data.monthly.map((m) => m.ms)}
              labels={months.map((d) => d.toLocaleDateString(locale(), { month: 'short' }))}
              fullLabels={months.map((d) => d.toLocaleDateString(locale(), { month: 'long', year: 'numeric' }))}
            />
          </div>
        </div>

        <div className="row" style={{ marginTop: 8 }}>
          <h2 className="section-title" style={{ margin: 0 }}>
            {t('Top')}
          </h2>
          <span className="spacer" />
          <Segmented
            value={rankMetric}
            onChange={setRankMetric}
            options={[
              { value: 'time', label: t('By time') },
              { value: 'plays', label: t('By plays') }
            ]}
          />
        </div>
        <div className="chart-grid">
          <div className="chart-card">
            <h3>{t('Songs')}</h3>
            <Ranked
              items={sortRank(data.topTracks)}
              metric={rankMetric}
              empty={t('No songs yet')}
              onOpen={(it) => it.trackId && void player.playTracks([it.trackId], 0, { type: 'library', id: null, label: t('Statistics') })}
            />
          </div>
          <div className="chart-card">
            <h3>{t('Artists')}</h3>
            <Ranked items={sortRank(data.topArtists)} metric={rankMetric} round empty={t('No artists yet')} onOpen={(it) => navigate({ view: 'artist', key: artistKeyOf(it.label) })} />
          </div>
          <div className="chart-card">
            <h3>{t('Albums')}</h3>
            <Ranked items={sortRank(data.topAlbums)} metric={rankMetric} empty={t('No albums yet')} />
          </div>
          <div className="chart-card">
            <h3>{t('Genres')}</h3>
            <Ranked items={sortRank(data.topGenres)} metric={rankMetric} empty={t('No genres yet')} />
          </div>
        </div>

        {data.playlists.length > 0 && (
          <div className="chart-card wide">
            <h3>{t('Playlists')}</h3>
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t('Playlist')}</th>
                  <th className="right">{t('Listening')}</th>
                  <th className="right">{t('Plays')}</th>
                  <th className="right">{t('Sessions')}</th>
                  <th className="right">{t('Avg. session')}</th>
                </tr>
              </thead>
              <tbody>
                {data.playlists.map((p) => (
                  <tr key={p.playlistId} className="clickable" onClick={() => navigate({ view: 'playlist', id: p.playlistId })}>
                    <td>{p.name}</td>
                    <td className="right num">{formatHours(p.listenedMs)}</td>
                    <td className="right num">{p.plays.toLocaleString(locale())}</td>
                    <td className="right num">{p.sessions.toLocaleString(locale())}</td>
                    <td className="right num">{formatDuration(p.avgSessionMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </View>
  )
}
