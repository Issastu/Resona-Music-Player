import { useEffect, useState, type ReactNode } from 'react'
import { DYNAMICS_PRESETS, EQ_FREQUENCIES, EQ_PRESETS, autoPreampDb, formatPercent, type DynamicsConfig, type DynamicsPresetId } from '@shared/audio'
import { ACCENTS, type AccentId, type DeepPartial, type Settings } from '@shared/settings'
import type { AppInfo, DataUsage, ToolStatus } from '@shared/types'
import { invoke } from '../lib/api'
import { formatBytes, formatDb } from '../lib/format'
import { useLibrary } from '../state/library'
import { useSettings, updateSettings } from '../state/settings'
import { errorMessage, navigate, toast, useUi } from '../state/ui'
import { LANGUAGES, t, locale } from '../i18n'
import { Icon, type IconName } from '../components/Icon'
import { Range, Segmented, Select, Switch } from '../components/ui'
import { confirmDialog } from '../components/overlays'
import { addMusicFolder } from './Songs'
import { FORMAT_OPTIONS, QUALITY_OPTIONS } from './Import'
import { View } from './common'

const SECTIONS: { id: string; label: string; icon: IconName }[] = [
  { id: 'general', label: 'General', icon: 'settings' },
  { id: 'playback', label: 'Playback', icon: 'play' },
  { id: 'audio', label: 'Sound', icon: 'loudness' },
  { id: 'interface', label: 'Appearance', icon: 'palette' },
  { id: 'library', label: 'Library', icon: 'songs' },
  { id: 'privacy', label: 'Privacy & data', icon: 'shield' },
  { id: 'shortcuts', label: 'Shortcuts', icon: 'keyboard' },
  { id: 'about', label: 'About', icon: 'info' }
]

const set = (patch: DeepPartial<Settings>) => void updateSettings(patch).catch((err) => toast(errorMessage(err), 'error'))

function Row({ label, hint, children, stack }: { label: string; hint?: ReactNode; children: ReactNode; stack?: boolean }): ReactNode {
  return (
    <div className={`set-row ${stack ? 'stack' : ''}`}>
      <div className="set-text">
        <span className="set-label">{label}</span>
        {hint && <span className="set-hint">{hint}</span>}
      </div>
      <div className="set-control">{children}</div>
    </div>
  )
}

function Group({ title, children }: { title?: string; children: ReactNode }): ReactNode {
  return (
    <div className="set-group">
      {title && <h3 className="set-group-title">{title}</h3>}
      {children}
    </div>
  )
}

function NumberField({ value, onChange, min, max, step = 1, unit, width = 76 }: { value: number; onChange: (v: number) => void; min: number; max: number; step?: number; unit?: string; width?: number }): ReactNode {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  const commit = () => {
    const n = Number(draft.replace(',', '.'))
    if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, Math.round(n / step) * step)))
    else setDraft(String(value))
  }
  return (
    <span className="row" style={{ gap: 6 }}>
      <input
        className="input num"
        style={{ width, textAlign: 'right' }}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
      {unit && <span className="faint">{unit}</span>}
    </span>
  )
}

/* ───────── sections ───────── */

function General({ s }: { s: Settings }): ReactNode {
  return (
    <>
      <Group>
        <Row label={t('Language')}>
          <Select value={s.general.language} onChange={(language) => set({ general: { language } })} options={LANGUAGES.map((l) => ({ value: l.id, label: l.label }))} />
        </Row>
        <Row label={t('Start in')}>
          <Select
            value={s.general.startupView}
            onChange={(startupView) => set({ general: { startupView } })}
            options={[
              { value: 'last', label: t('Where I left off') },
              { value: 'songs', label: t('Songs') },
              { value: 'albums', label: t('Albums') },
              { value: 'artists', label: t('Artists') },
              { value: 'statistics', label: t('Statistics') }
            ]}
          />
        </Row>
        <Row label={t('Restore the queue on startup')} hint={t('Reopen with the same queue and track.')}>
          <Switch checked={s.general.restoreSession} onChange={(restoreSession) => set({ general: { restoreSession } })} />
        </Row>
        <Row label={t('Start playing automatically')} hint={t('Resume playback as soon as Resona opens.')}>
          <Switch checked={s.general.autoplayOnStartup} disabled={!s.general.restoreSession} onChange={(autoplayOnStartup) => set({ general: { autoplayOnStartup } })} />
        </Row>
        <Row label={t('Open at sign-in')}>
          <Switch checked={s.general.openAtLogin} onChange={(openAtLogin) => set({ general: { openAtLogin } })} />
        </Row>
        <Row label={t('Keep running in the tray when closed')}>
          <Switch checked={s.general.closeToTray} onChange={(closeToTray) => set({ general: { closeToTray } })} />
        </Row>
        <Row label={t('Track change notifications')} hint={t('Shown only while Resona is in the background.')}>
          <Switch checked={s.general.notifications} onChange={(notifications) => set({ general: { notifications } })} />
        </Row>
        <Row label={t('Global shortcuts')} hint={t('Ctrl+Alt+Space, arrows — work even when Resona is not focused. Media keys always work.')}>
          <Switch checked={s.general.globalShortcuts} onChange={(globalShortcuts) => set({ general: { globalShortcuts } })} />
        </Row>
      </Group>
      <Group title={t('Music folder')}>
        <Row label={t('Default music folder')} hint={t('Downloads and copied imports are saved here.')} stack>
          <div className="row" style={{ gap: 6, width: '100%' }}>
            <input className="input mono" style={{ flex: 1, fontSize: 12 }} readOnly value={s.general.musicFolder} />
            <button
              type="button"
              className="btn"
              onClick={async () => {
                const [dir] = await invoke('app.openDialog', { kind: 'folder' })
                if (dir) set({ general: { musicFolder: dir } })
              }}
            >
              {t('Change…')}
            </button>
          </div>
        </Row>
      </Group>
    </>
  )
}

function Playback({ s }: { s: Settings }): ReactNode {
  return (
    <Group>
      <Row label={t('Default volume')} hint={t('Used for tracks that have no volume of their own. Resona never starts a new track at 100%.')}>
        <div className="row" style={{ gap: 10, width: 220 }}>
          <Range value={s.playback.defaultVolume} min={0.05} max={1} step={0.01} onChange={(v) => set({ playback: { defaultVolume: v } })} alwaysThumb />
          <span className="num" style={{ width: 40, textAlign: 'right' }}>
            {formatPercent(s.playback.defaultVolume)}
          </span>
        </div>
      </Row>
      <Row label={t('Remember playback position')} hint={t('Continue from the same second after a restart.')}>
        <Switch checked={s.playback.rememberPosition} onChange={(rememberPosition) => set({ playback: { rememberPosition } })} />
      </Row>
      <Row label={t('Gapless playback')} hint={t('Start the next track without a gap (live albums, DJ mixes).')}>
        <Switch checked={s.playback.gapless} onChange={(gapless) => set({ playback: { gapless } })} />
      </Row>
      <Row label={t('Crossfade')} hint={t('Blend the end of one track into the next.')}>
        <div className="row" style={{ gap: 10 }}>
          {s.playback.crossfade && <NumberField value={s.playback.crossfadeSeconds} min={1} max={12} onChange={(crossfadeSeconds) => set({ playback: { crossfadeSeconds } })} unit={t('s')} width={56} />}
          <Switch checked={s.playback.crossfade} onChange={(crossfade) => set({ playback: { crossfade } })} />
        </div>
      </Row>
      <Row label={t('Fade on pause and resume')}>
        <Switch checked={s.playback.fadeOnPause} onChange={(fadeOnPause) => set({ playback: { fadeOnPause } })} />
      </Row>
      <Row label={t('Playback speed')}>
        <Select
          value={s.playback.playbackRate}
          onChange={(playbackRate) => set({ playback: { playbackRate } })}
          options={[0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2].map((v) => ({ value: v, label: `${v}×` }))}
        />
      </Row>
      <Row label={t('Keep pitch when changing speed')}>
        <Switch checked={s.playback.preservePitch} onChange={(preservePitch) => set({ playback: { preservePitch } })} />
      </Row>
    </Group>
  )
}

const PRESET_INFO: Record<Exclude<DynamicsPresetId, 'custom'>, string> = {
  off: 'No loudness changes. A transparent clip guard still prevents distortion.',
  low: 'Gentle. Evens out track levels toward −16 LUFS with very light compression. Best for well-mastered music.',
  medium: 'Balanced. −14 LUFS with moderate compression — quiet and loud tracks sit close together.',
  high: 'Strong. −13 LUFS with firmer compression for noisy places, cars or mixed sources.'
}

function DynamicsEditor({ cfg, onChange }: { cfg: DynamicsConfig; onChange: (c: DynamicsConfig) => void }): ReactNode {
  const c = cfg.compressor
  const l = cfg.limiter
  return (
    <Group title={t('Advanced')}>
      <Row label={t('Normalize loudness')}>
        <Switch checked={cfg.normalize} onChange={(normalize) => onChange({ ...cfg, normalize })} />
      </Row>
      <Row label={t('Loudness target')} hint={t('Integrated loudness every track is brought to (EBU R128).')}>
        <NumberField value={cfg.targetLufs} min={-30} max={-6} step={0.5} unit="LUFS" onChange={(targetLufs) => onChange({ ...cfg, targetLufs })} />
      </Row>
      <Row label={t('Maximum boost')} hint={t('Quiet tracks are never raised by more than this.')}>
        <NumberField value={cfg.maxBoostDb} min={0} max={20} step={0.5} unit="dB" onChange={(maxBoostDb) => onChange({ ...cfg, maxBoostDb })} />
      </Row>
      <Row label={t('Peak allowance into the limiter')} hint={t('How far a boosted track may exceed the ceiling before the boost is reduced.')}>
        <NumberField value={cfg.limiterAllowanceDb} min={0} max={12} step={0.5} unit="dB" onChange={(limiterAllowanceDb) => onChange({ ...cfg, limiterAllowanceDb })} />
      </Row>
      <Row label={t('Compressor')}>
        <Switch checked={c.enabled} onChange={(enabled) => onChange({ ...cfg, compressor: { ...c, enabled } })} />
      </Row>
      {c.enabled && (
        <>
          <Row label={t('Threshold (relative to target)')}>
            <NumberField value={c.thresholdDb} min={-24} max={12} step={0.5} unit="dB" onChange={(thresholdDb) => onChange({ ...cfg, compressor: { ...c, thresholdDb } })} />
          </Row>
          <Row label={t('Ratio')}>
            <NumberField value={c.ratio} min={1} max={20} step={0.1} unit=":1" onChange={(ratio) => onChange({ ...cfg, compressor: { ...c, ratio } })} />
          </Row>
          <Row label={t('Knee')}>
            <NumberField value={c.kneeDb} min={0} max={24} step={0.5} unit="dB" onChange={(kneeDb) => onChange({ ...cfg, compressor: { ...c, kneeDb } })} />
          </Row>
          <Row label={t('Attack')}>
            <NumberField value={c.attackMs} min={0.5} max={200} step={0.5} unit="ms" onChange={(attackMs) => onChange({ ...cfg, compressor: { ...c, attackMs } })} />
          </Row>
          <Row label={t('Release')}>
            <NumberField value={c.releaseMs} min={10} max={2000} step={5} unit="ms" onChange={(releaseMs) => onChange({ ...cfg, compressor: { ...c, releaseMs } })} />
          </Row>
          <Row label={t('Make-up gain')}>
            <NumberField value={c.makeupDb} min={0} max={12} step={0.5} unit="dB" onChange={(makeupDb) => onChange({ ...cfg, compressor: { ...c, makeupDb } })} />
          </Row>
        </>
      )}
      <Row label={t('True-peak limiter')} hint={t('Oversampled look-ahead limiter on the output. Prevents clipping, including inter-sample peaks.')}>
        <Switch checked={l.enabled} onChange={(enabled) => onChange({ ...cfg, limiter: { ...l, enabled } })} />
      </Row>
      {l.enabled && (
        <>
          <Row label={t('Ceiling')}>
            <NumberField value={l.ceilingDbtp} min={-6} max={0} step={0.1} unit="dBTP" onChange={(ceilingDbtp) => onChange({ ...cfg, limiter: { ...l, ceilingDbtp } })} />
          </Row>
          <Row label={t('Limiter release')}>
            <NumberField value={l.releaseMs} min={10} max={1000} step={5} unit="ms" onChange={(releaseMs) => onChange({ ...cfg, limiter: { ...l, releaseMs } })} />
          </Row>
        </>
      )}
    </Group>
  )
}

function OutputDevices({ s }: { s: Settings }): ReactNode {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  useEffect(() => {
    const load = async () => {
      try {
        await invoke('app.audioDevicesPermission')
        const all = await navigator.mediaDevices.enumerateDevices()
        setDevices(all.filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications'))
      } catch {
        setDevices([])
      }
    }
    void load()
    navigator.mediaDevices.addEventListener('devicechange', load)
    return () => navigator.mediaDevices.removeEventListener('devicechange', load)
  }, [])
  return (
    <Select
      value={s.audio.outputDeviceId}
      onChange={(outputDeviceId) => set({ audio: { outputDeviceId } })}
      style={{ maxWidth: 300 }}
      options={[{ value: 'default', label: t('System default') }, ...devices.map((d, i) => ({ value: d.deviceId, label: d.label || t('Output {n}', { n: i + 1 }) }))]}
    />
  )
}

function Equalizer({ s }: { s: Settings }): ReactNode {
  const eq = s.audio.eq
  const preamp = eq.autoPreamp ? autoPreampDb(eq.bands) : eq.preampDb
  const setBand = (i: number, v: number) => set({ audio: { eq: { bands: eq.bands.map((b, j) => (j === i ? v : b)), presetId: 'custom' } } })
  return (
    <Group title={t('Equalizer')}>
      <Row label={t('Equalizer')}>
        <div className="row" style={{ gap: 10 }}>
          <Select
            value={EQ_PRESETS.some((p) => p.id === eq.presetId) ? eq.presetId : 'custom'}
            disabled={!eq.enabled}
            onChange={(presetId) => {
              const p = EQ_PRESETS.find((x) => x.id === presetId)
              if (p) set({ audio: { eq: { presetId, bands: [...p.bands] } } })
            }}
            options={[...EQ_PRESETS.map((p) => ({ value: p.id, label: t(p.name) })), ...(EQ_PRESETS.some((p) => p.id === eq.presetId) ? [] : [{ value: 'custom', label: t('Custom') }])]}
          />
          <Switch checked={eq.enabled} onChange={(enabled) => set({ audio: { eq: { enabled } } })} />
        </div>
      </Row>
      <div className={`eq ${eq.enabled ? '' : 'disabled'}`}>
        {EQ_FREQUENCIES.map((f, i) => (
          <div key={f} className="eq-band">
            <span className="eq-val num">{eq.bands[i] > 0 ? '+' : ''}{eq.bands[i].toFixed(1)}</span>
            <input
              type="range"
              className="eq-slider"
              min={-12}
              max={12}
              step={0.5}
              value={eq.bands[i]}
              disabled={!eq.enabled}
              aria-label={`${f} Hz`}
              onChange={(e) => setBand(i, Number(e.target.value))}
              onDoubleClick={() => setBand(i, 0)}
            />
            <span className="eq-freq num">{f >= 1000 ? `${f / 1000}k` : f}</span>
          </div>
        ))}
      </div>
      <Row label={t('Pre-amp')} hint={t('Automatic pre-amp lowers the level by the largest boost so the EQ can’t clip.')}>
        <div className="row" style={{ gap: 10 }}>
          <span className="num faint">{formatDb(preamp)}</span>
          {!eq.autoPreamp && <NumberField value={eq.preampDb} min={-12} max={6} step={0.5} unit="dB" onChange={(preampDb) => set({ audio: { eq: { preampDb } } })} width={60} />}
          <Segmented
            value={eq.autoPreamp ? 'auto' : 'manual'}
            disabled={!eq.enabled}
            onChange={(v) => set({ audio: { eq: { autoPreamp: v === 'auto' } } })}
            options={[
              { value: 'auto', label: t('Auto') },
              { value: 'manual', label: t('Manual') }
            ]}
          />
        </div>
      </Row>
    </Group>
  )
}

function Audio({ s }: { s: Settings }): ReactNode {
  const analysis = useLibrary((st) => st.analysis)
  const preset = s.audio.preset
  const choosePreset = (p: DynamicsPresetId) => {
    if (p === 'custom' && preset !== 'custom') set({ audio: { preset: 'custom', custom: structuredClone(DYNAMICS_PRESETS[preset as Exclude<DynamicsPresetId, 'custom'>] ?? DYNAMICS_PRESETS.medium) } })
    else set({ audio: { preset: p } })
  }
  return (
    <>
      <Group title={t('Loudness normalization')}>
        <div className="preset-cards">
          {(['off', 'low', 'medium', 'high'] as const).map((p) => (
            <button key={p} type="button" className={`preset-card ${preset === p ? 'on' : ''}`} onClick={() => choosePreset(p)}>
              <span className="preset-name">{p === 'off' ? t('Off') : t(p[0].toUpperCase() + p.slice(1))}</span>
              <span className="preset-desc">{t(PRESET_INFO[p])}</span>
              {p !== 'off' && (
                <span className="preset-spec num">
                  {DYNAMICS_PRESETS[p].targetLufs} LUFS · {DYNAMICS_PRESETS[p].compressor.ratio}:1 · {DYNAMICS_PRESETS[p].limiter.ceilingDbtp} dBTP
                </span>
              )}
            </button>
          ))}
          <button type="button" className={`preset-card ${preset === 'custom' ? 'on' : ''}`} onClick={() => choosePreset('custom')}>
            <span className="preset-name">{t('Custom')}</span>
            <span className="preset-desc">{t('Set the target, compressor and limiter yourself.')}</span>
          </button>
        </div>
        <Row label={t('Use ReplayGain tags until a track is analyzed')}>
          <Switch checked={s.audio.useReplayGainTags} onChange={(useReplayGainTags) => set({ audio: { useReplayGainTags } })} />
        </Row>
        <Row
          label={t('Loudness analysis')}
          hint={
            analysis?.available === false
              ? t('FFmpeg is needed to measure loudness. Set it in Library.')
              : analysis?.active
                ? t('{done} analyzed, {n} remaining', { done: analysis.done, n: analysis.pending })
                : t('Each track is measured once (EBU R128 integrated loudness, loudness range and true peak).')
          }
        >
          <div className="row" style={{ gap: 8 }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={async () => {
                const ok = await confirmDialog({ title: t('Analyze every track again?'), message: t('This re-measures the whole library in the background.'), confirmLabel: t('Re-analyze') })
                if (ok) await invoke('library.reanalyzeAll')
              }}
            >
              {t('Re-analyze all')}
            </button>
            <Switch checked={s.library.analyzeLoudness} onChange={(analyzeLoudness) => set({ library: { analyzeLoudness } })} />
          </div>
        </Row>
      </Group>
      {preset === 'custom' && <DynamicsEditor cfg={s.audio.custom} onChange={(custom) => set({ audio: { custom } })} />}
      <Equalizer s={s} />
      <Group title={t('Output')}>
        <Row label={t('Output device')}>
          <OutputDevices s={s} />
        </Row>
        <Row label={t('Processing sample rate')} hint={t('“Automatic” follows the output device and avoids resampling.')}>
          <Select
            value={s.audio.sampleRate}
            onChange={(sampleRate) => set({ audio: { sampleRate } })}
            options={[
              { value: 'auto', label: t('Automatic') },
              { value: '44100', label: '44.1 kHz' },
              { value: '48000', label: '48 kHz' },
              { value: '96000', label: '96 kHz' }
            ]}
          />
        </Row>
        <Row label={t('True-peak detection')} hint={t('Oversampling used by the limiter to find peaks between samples.')}>
          <Segmented
            value={s.audio.oversampling}
            onChange={(oversampling) => set({ audio: { oversampling } })}
            options={[
              { value: 2, label: t('2× (lighter)') },
              { value: 4, label: t('4× (more precise)') }
            ]}
          />
        </Row>
      </Group>
    </>
  )
}

function Appearance({ s }: { s: Settings }): ReactNode {
  return (
    <Group>
      <Row label={t('Theme')}>
        <Segmented
          value={s.interface.theme}
          onChange={(theme) => set({ interface: { theme } })}
          options={[
            { value: 'dark', label: t('Dark') },
            { value: 'light', label: t('Light') },
            { value: 'system', label: t('System') }
          ]}
        />
      </Row>
      <Row label={t('Accent color')}>
        <div className="swatches">
          {(Object.keys(ACCENTS) as AccentId[]).map((id) => (
            <button
              key={id}
              type="button"
              className={`swatch ${s.interface.accent === id ? 'on' : ''}`}
              style={{ background: ACCENTS[id].dark }}
              aria-label={t(ACCENTS[id].label)}
              data-tip={t(ACCENTS[id].label)}
              onClick={() => set({ interface: { accent: id } })}
            />
          ))}
        </div>
      </Row>
      <Row label={t('Compact layout')} hint={t('Denser lists and a slimmer player bar.')}>
        <Switch checked={s.interface.compact} onChange={(compact) => set({ interface: { compact } })} />
      </Row>
      <Row label={t('Artwork in track lists')}>
        <Switch checked={s.interface.artworkInLists} onChange={(artworkInLists) => set({ interface: { artworkInLists } })} />
      </Row>
      <Row label={t('Now playing artwork')}>
        <Segmented
          value={s.interface.nowPlayingArtwork}
          onChange={(nowPlayingArtwork) => set({ interface: { nowPlayingArtwork } })}
          options={[
            { value: 'large', label: t('Large') },
            { value: 'small', label: t('Small') }
          ]}
        />
      </Row>
      <Row label={t('Animations')}>
        <Segmented
          value={s.interface.animations}
          onChange={(animations) => set({ interface: { animations } })}
          options={[
            { value: 'full', label: t('Full') },
            { value: 'reduced', label: t('Reduced') },
            { value: 'off', label: t('Off') }
          ]}
        />
      </Row>
      <Row label={t('Visualizer on Now playing')}>
        <Switch checked={s.interface.visualizer} onChange={(visualizer) => set({ interface: { visualizer } })} />
      </Row>
      <Row label={t('Mini player stays on top')}>
        <Switch
          checked={s.interface.miniAlwaysOnTop}
          onChange={(miniAlwaysOnTop) => {
            set({ interface: { miniAlwaysOnTop } })
            void invoke('app.setMiniAlwaysOnTop', miniAlwaysOnTop)
          }}
        />
      </Row>
    </Group>
  )
}

function ToolPath({ label, kind, value, onChange, status }: { label: string; kind: 'ffmpeg' | 'ytdlp'; value: string; onChange: (v: string) => void; status: ToolStatus | null }): ReactNode {
  const st = status ? (kind === 'ffmpeg' ? status.ffmpeg : status.ytdlp) : null
  return (
    <Row
      label={label}
      stack
      hint={
        st ? (
          st.available ? (
            <>
              {t('Using {source} copy', { source: t(st.source ?? 'system') })}
              {st.version ? ` · ${st.version}` : ''}
            </>
          ) : (
            <span className="danger-text">{t('Not found')}</span>
          )
        ) : undefined
      }
    >
      <div className="row" style={{ gap: 6, width: '100%' }}>
        <input className="input mono" style={{ flex: 1, fontSize: 12 }} readOnly value={value || st?.path || ''} placeholder={t('Automatic')} />
        <button
          type="button"
          className="btn"
          onClick={async () => {
            const [file] = await invoke('app.openDialog', { kind: 'executable' })
            if (file) onChange(file)
          }}
        >
          {t('Choose…')}
        </button>
        {value && (
          <button type="button" className="btn btn-ghost" onClick={() => onChange('')}>
            {t('Automatic')}
          </button>
        )}
      </div>
    </Row>
  )
}

function Library({ s }: { s: Settings }): ReactNode {
  const folders = useLibrary((st) => st.folders)
  const scan = useLibrary((st) => st.scan)
  const [tools, setTools] = useState<ToolStatus | null>(null)
  const [updating, setUpdating] = useState(false)
  useEffect(() => {
    void invoke('import.tools').then(setTools).catch(() => undefined)
  }, [s.library.ffmpegPath, s.library.ytdlpPath])
  return (
    <>
      <Group title={t('Folders')}>
        {folders.length === 0 && <p className="faint">{t('No folders yet. Add the folder where your music lives.')}</p>}
        {folders.map((f) => (
          <div key={f.id} className="folder-row">
            <Icon name="folder" size={15} />
            <span className="mono ellipsis" style={{ flex: 1 }} title={f.path}>
              {f.path}
            </span>
            <span className="faint num">{t('{n} tracks', { n: f.trackCount.toLocaleString(locale()) })}</span>
            <button type="button" className="icon-btn sm" aria-label={t('Open folder')} onClick={() => void invoke('app.openPath', f.path)}>
              <Icon name="external" size={13} />
            </button>
            <button
              type="button"
              className="icon-btn sm"
              aria-label={t('Remove folder')}
              onClick={async () => {
                const ok = await confirmDialog({
                  title: t('Remove this folder?'),
                  message: t('Its tracks are removed from the library (statistics are kept). Files on disk are not touched.'),
                  confirmLabel: t('Remove'),
                  danger: true
                })
                if (ok) await invoke('library.removeFolder', f.id, true)
              }}
            >
              <Icon name="close" size={13} />
            </button>
          </div>
        ))}
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn" onClick={() => void addMusicFolder()}>
            <Icon name="folder-plus" size={14} /> {t('Add folder…')}
          </button>
          <button type="button" className="btn btn-ghost" disabled={scan?.active} onClick={() => void invoke('library.rescan')}>
            {scan?.active ? <span className="spinner" /> : <Icon name="refresh" size={14} />} {t('Scan now')}
          </button>
        </div>
        <Row label={t('Watch folders for changes')} hint={t('New, changed and removed files are picked up automatically.')}>
          <Switch checked={s.library.autoScan} onChange={(autoScan) => set({ library: { autoScan } })} />
        </Row>
        <Row label={t('Scan on startup')}>
          <Switch checked={s.library.scanOnStartup} onChange={(scanOnStartup) => set({ library: { scanOnStartup } })} />
        </Row>
      </Group>
      <Group title={t('Metadata and artwork')}>
        <Row label={t('Write edits into the files')} hint={t('When off, edits are kept in Resona only and files are never modified.')}>
          <Switch checked={s.library.writeTagsToFiles} onChange={(writeTagsToFiles) => set({ library: { writeTagsToFiles } })} />
        </Row>
        <Row label={t('Find missing artwork online')} hint={t('Looks up album covers on MusicBrainz / Cover Art Archive. Only album and artist names are sent.')}>
          <Switch checked={s.library.fetchArtworkOnline} onChange={(fetchArtworkOnline) => set({ library: { fetchArtworkOnline } })} />
        </Row>
      </Group>
      <Group title={t('Imports')}>
        <Row label={t('When importing files')}>
          <Select
            value={s.library.importMode}
            onChange={(importMode) => set({ library: { importMode } })}
            options={[
              { value: 'reference', label: t('Leave them where they are') },
              { value: 'copy', label: t('Copy into the music folder') },
              { value: 'move', label: t('Move into the music folder') }
            ]}
          />
        </Row>
        <Row label={t('Download format')}>
          <Select value={s.library.downloadFormat} onChange={(downloadFormat) => set({ library: { downloadFormat } })} options={FORMAT_OPTIONS.map((o) => ({ ...o, label: t(o.label) }))} />
        </Row>
        <Row label={t('Download quality')}>
          <Select value={s.library.downloadQuality} onChange={(downloadQuality) => set({ library: { downloadQuality } })} options={QUALITY_OPTIONS.map((o) => ({ ...o, label: t(o.label) }))} />
        </Row>
      </Group>
      <Group title={t('Tools')}>
        <ToolPath label="FFmpeg" kind="ffmpeg" value={s.library.ffmpegPath} status={tools} onChange={(ffmpegPath) => set({ library: { ffmpegPath } })} />
        <ToolPath label="yt-dlp" kind="ytdlp" value={s.library.ytdlpPath} status={tools} onChange={(ytdlpPath) => set({ library: { ytdlpPath } })} />
        {tools?.ytdlp.available && tools.ytdlp.source === 'managed' && (
          <div className="row">
            <button
              type="button"
              className="btn btn-sm"
              disabled={updating}
              onClick={async () => {
                setUpdating(true)
                try {
                  const r = await invoke('import.updateYtDlp')
                  toast(r.ok ? t('yt-dlp is up to date') : r.output, r.ok ? 'success' : 'error')
                  setTools(await invoke('import.tools'))
                } finally {
                  setUpdating(false)
                }
              }}
            >
              {updating ? <span className="spinner" /> : <Icon name="refresh" size={13} />} {t('Update yt-dlp')}
            </button>
          </div>
        )}
      </Group>
      <Group title={t('Library tools')}>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn" onClick={() => navigate({ view: 'duplicates' })}>
            <Icon name="duplicate" size={14} /> {t('Find duplicates')}
          </button>
          <button type="button" className="btn" onClick={() => navigate({ view: 'missing' })}>
            <Icon name="alert" size={14} /> {t('Missing files')}
          </button>
          <button type="button" className="btn" onClick={() => navigate({ view: 'deleted' })}>
            <Icon name="trash" size={14} /> {t('Recently deleted')}
          </button>
          <button
            type="button"
            className="btn"
            onClick={async () => {
              const ids = [...useLibrary.getState().byId.values()].filter((x) => !x.artworkId && x.deletedAt === null).map((x) => x.id)
              if (!ids.length) return toast(t('Every track already has artwork'))
              toast(t('Looking up artwork for {n} tracks…', { n: ids.length }))
              const r = await invoke('library.fetchArtworkOnline', ids)
              toast(t('Found artwork for {n} of {m} albums', { n: r.found, m: r.searched }), 'success')
            }}
          >
            <Icon name="image" size={14} /> {t('Fetch missing artwork')}
          </button>
        </div>
      </Group>
    </>
  )
}

function Privacy({ s }: { s: Settings }): ReactNode {
  const [usage, setUsage] = useState<DataUsage | null>(null)
  const reload = () => void invoke('app.dataUsage').then(setUsage).catch(() => undefined)
  useEffect(reload, [])
  return (
    <>
      <Group title={t('History')}>
        <Row label={t('Record listening history')} hint={t('Powers statistics, most played and recently played. Stored only on this computer.')}>
          <Switch checked={s.privacy.recordHistory} onChange={(recordHistory) => set({ privacy: { recordHistory } })} />
        </Row>
        <Row label={t('Clear history older than…')}>
          <Select<number>
            value={0}
            onChange={async (days) => {
              if (!days) return
              const ok = await confirmDialog({ title: t('Delete plays older than {n} days?', { n: days }), message: t('Statistics for that period are removed.'), confirmLabel: t('Delete'), danger: true })
              if (!ok) return
              const n = await invoke('stats.clearHistoryBefore', Date.now() - days * 86400000)
              toast(t('Removed {n} plays', { n }), 'success')
              reload()
            }}
            options={[
              { value: 0, label: t('Choose…') },
              { value: 30, label: t('30 days') },
              { value: 90, label: t('90 days') },
              { value: 365, label: t('1 year') }
            ]}
          />
        </Row>
        <Row label={t('Reset all statistics')} hint={t('Deletes every recorded play, session and play count.')}>
          <button
            type="button"
            className="btn btn-danger"
            onClick={async () => {
              const ok = await confirmDialog({ title: t('Reset all statistics?'), message: t('This cannot be undone.'), confirmLabel: t('Reset'), danger: true })
              if (ok) {
                await invoke('stats.reset')
                toast(t('Statistics reset'), 'success')
                reload()
              }
            }}
          >
            {t('Reset…')}
          </button>
        </Row>
      </Group>
      <Group title={t('Online features')}>
        <Row label={t('Look up lyrics online')} hint={t('Sends the title, artist, album and length to LRCLIB when you search.')}>
          <Switch checked={s.privacy.onlineLyrics} onChange={(onlineLyrics) => set({ privacy: { onlineLyrics } })} />
        </Row>
      </Group>
      <Group title={t('Recently deleted')}>
        <Row label={t('Delete removed tracks permanently after')}>
          <Select<number>
            value={s.privacy.purgeDeletedAfterDays}
            onChange={(purgeDeletedAfterDays) => set({ privacy: { purgeDeletedAfterDays } })}
            options={[
              { value: 7, label: t('7 days') },
              { value: 30, label: t('30 days') },
              { value: 90, label: t('90 days') },
              { value: 0, label: t('Never') }
            ]}
          />
        </Row>
      </Group>
      <Group title={t('Local data')}>
        {usage && (
          <dl className="kv">
            <dt>{t('Database')}</dt>
            <dd className="num">
              {formatBytes(usage.databaseBytes)} · {t('{n} tracks', { n: usage.tracks.toLocaleString(locale()) })} · {t('{n} plays', { n: usage.plays.toLocaleString(locale()) })}
            </dd>
            <dt>{t('Artwork cache')}</dt>
            <dd className="num">
              {formatBytes(usage.artworkBytes)} · {t('{n} files', { n: usage.artworkFiles.toLocaleString(locale()) })}
            </dd>
          </dl>
        )}
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn"
            onClick={async () => {
              try {
                const file = await invoke('app.backup')
                if (file) toast(t('Backup saved'), 'success', { label: t('Show'), run: () => void invoke('app.showItemInFolder', file) })
              } catch (err) {
                toast(errorMessage(err), 'error')
              }
            }}
          >
            <Icon name="database" size={14} /> {t('Back up…')}
          </button>
          <button
            type="button"
            className="btn"
            onClick={async () => {
              const ok = await confirmDialog({
                title: t('Restore from a backup?'),
                message: t('Your library, playlists, volume profiles, statistics and settings are replaced by the backup. Resona restarts. The current data is kept as a safety copy.'),
                confirmLabel: t('Choose backup…')
              })
              if (!ok) return
              try {
                const r = await invoke('app.restore')
                if (!r.ok && r.message) toast(r.message, 'error')
              } catch (err) {
                toast(errorMessage(err), 'error')
              }
            }}
          >
            <Icon name="undo" size={14} /> {t('Restore…')}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={async () => {
              await invoke('app.clearArtworkCache')
              toast(t('Unused artwork removed'), 'success')
              reload()
            }}
          >
            {t('Clean artwork cache')}
          </button>
        </div>
      </Group>
    </>
  )
}

export const SHORTCUTS: [string, string][] = [
  ['Space', 'Play / pause'],
  ['Ctrl + →  /  Ctrl + ←', 'Next / previous track'],
  ['Shift + →  /  Shift + ←', 'Seek 10 seconds'],
  ['Ctrl + ↑  /  Ctrl + ↓', 'Volume up / down'],
  ['M', 'Mute'],
  ['Ctrl + S', 'Shuffle'],
  ['Ctrl + R', 'Repeat mode'],
  ['Ctrl + L', 'Favorite the playing track'],
  ['Ctrl + F', 'Search'],
  ['Ctrl + Q', 'Queue'],
  ['Ctrl + Shift + L', 'Lyrics'],
  ['Ctrl + I', 'Track info'],
  ['Ctrl + N', 'New playlist'],
  ['Ctrl + Shift + M', 'Mini player'],
  ['Ctrl + ,', 'Settings'],
  ['Alt + ←  /  Alt + →', 'Back / forward'],
  ['Enter', 'Play the selected track'],
  ['Delete', 'Remove the selected tracks'],
  ['Ctrl + Alt + Space / → / ← / ↑ / ↓', 'Global: play, next, previous, volume (any app)'],
  ['Media keys', 'Play, pause, next, previous (any app)']
]

function Shortcuts(): ReactNode {
  return (
    <Group>
      <table className="data-table shortcuts">
        <tbody>
          {SHORTCUTS.map(([k, v]) => (
            <tr key={k}>
              <td>
                {k.split('  /  ').map((part, i) => (
                  <span key={i}>
                    {i > 0 && <span className="faint"> / </span>}
                    <span className="kbd">{part}</span>
                  </span>
                ))}
              </td>
              <td className="muted">{t(v)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Group>
  )
}

function About(): ReactNode {
  const [info, setInfo] = useState<AppInfo | null>(null)
  useEffect(() => void invoke('app.info').then(setInfo), [])
  return (
    <Group>
      <div className="about">
        <h2>Resona</h2>
        <p className="muted">{t('A precise, personal desktop music player.')}</p>
        {info && (
          <dl className="kv selectable">
            <dt>{t('Version')}</dt>
            <dd className="num">{info.version}</dd>
            <dt>Electron</dt>
            <dd className="num">
              {info.electron} · Chromium {info.chrome}
            </dd>
            <dt>{t('Data folder')}</dt>
            <dd>
              <button type="button" className="link-btn mono" onClick={() => void invoke('app.openPath', info.userData)}>
                {info.userData}
              </button>
            </dd>
          </dl>
        )}
        <p className="faint" style={{ marginTop: 12 }}>
          {t('Loudness is measured to EBU R128 / ITU-R BS.1770 with FFmpeg. Fonts: Geist (SIL Open Font License). Lyrics lookups use LRCLIB; artwork lookups use MusicBrainz and the Cover Art Archive.')}
        </p>
      </div>
    </Group>
  )
}

export function SettingsView({ section }: { section?: string }): ReactNode {
  const s = useSettings()
  const navigateTo = useUi((st) => st.navigate)
  const current = SECTIONS.find((x) => x.id === section)?.id ?? 'general'
  return (
    <View className="settings-view">
      <div className="settings">
        <nav className="settings-nav">
          <h1 className="vh-title" style={{ fontSize: 22, margin: '0 0 14px 10px' }}>
            {t('Settings')}
          </h1>
          {SECTIONS.map((x) => (
            <button key={x.id} type="button" className={`nav-item ${current === x.id ? 'active' : ''}`} onClick={() => navigateTo({ view: 'settings', section: x.id })}>
              <Icon name={x.icon} size={15} />
              <span className="nav-label">{t(x.label)}</span>
            </button>
          ))}
        </nav>
        <div className="settings-body">
          <h2 className="settings-title">{t(SECTIONS.find((x) => x.id === current)!.label)}</h2>
          {current === 'general' && <General s={s} />}
          {current === 'playback' && <Playback s={s} />}
          {current === 'audio' && <Audio s={s} />}
          {current === 'interface' && <Appearance s={s} />}
          {current === 'library' && <Library s={s} />}
          {current === 'privacy' && <Privacy s={s} />}
          {current === 'shortcuts' && <Shortcuts />}
          {current === 'about' && <About />}
        </div>
      </div>
    </View>
  )
}
