import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { AudioFormat, AudioQuality, ImportJob, ToolStatus, UrlProbe } from '@shared/types'
import { invoke } from '../lib/api'
import { formatTime } from '../lib/format'
import { usePlaylists } from '../state/playlists'
import { getSettings, useSettings, updateSettings } from '../state/settings'
import { ACTIVE_STATUSES, useImportJobs } from '../state/imports'
import { errorMessage, navigate, toast } from '../state/ui'
import { t } from '../i18n'
import { Icon } from '../components/Icon'
import { Progress, Select } from '../components/ui'
import { View, ViewHeader } from './common'

export const FORMAT_OPTIONS: { value: AudioFormat; label: string }[] = [
  { value: 'original', label: 'Original (no conversion)' },
  { value: 'm4a', label: 'M4A / AAC' },
  { value: 'mp3', label: 'MP3' },
  { value: 'opus', label: 'Opus' },
  { value: 'ogg', label: 'Ogg Vorbis' },
  { value: 'flac', label: 'FLAC (lossless)' },
  { value: 'wav', label: 'WAV (lossless)' }
]

export const QUALITY_OPTIONS: { value: AudioQuality; label: string }[] = [
  { value: 'best', label: 'Best available' },
  { value: '320', label: '320 kbps' },
  { value: '256', label: '256 kbps' },
  { value: '192', label: '192 kbps' },
  { value: '128', label: '128 kbps' }
]

function PlaylistPicker({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }): ReactNode {
  const all = usePlaylists((s) => s.snapshot.playlists)
  const playlists = useMemo(() => all.filter((p) => p.kind === 'manual'), [all])
  return (
    <Select<number>
      value={value ?? -1}
      onChange={(v) => onChange(v === -1 ? null : v)}
      options={[{ value: -1, label: t('Don’t add to a playlist') }, ...playlists.map((p) => ({ value: p.id, label: p.name }))]}
    />
  )
}

function FolderField({ value, onChange }: { value: string; onChange: (v: string) => void }): ReactNode {
  return (
    <div className="row" style={{ gap: 6 }}>
      <input className="input mono" style={{ flex: 1, fontSize: 12 }} value={value} readOnly title={value} />
      <button
        type="button"
        className="btn"
        onClick={async () => {
          const [dir] = await invoke('app.openDialog', { kind: 'folder', title: t('Save to folder') })
          if (dir) onChange(dir)
        }}
      >
        {t('Change…')}
      </button>
    </div>
  )
}

function ToolsNotice({ tools, onChange }: { tools: ToolStatus | null; onChange: (t: ToolStatus) => void }): ReactNode {
  const [busy, setBusy] = useState(false)
  if (!tools || (tools.ffmpeg.available && tools.ytdlp.available)) return null
  return (
    <div className="notice">
      <Icon name="alert" size={16} />
      <div className="col" style={{ gap: 4, flex: 1 }}>
        {!tools.ffmpeg.available && <span>{t('FFmpeg was not found. Format conversion and loudness analysis need it — set its location in Settings › Library.')}</span>}
        {!tools.ytdlp.available && <span>{t('Links from video and music sites need yt-dlp, a free open-source downloader. Direct links to audio files work without it.')}</span>}
      </div>
      {!tools.ytdlp.available && (
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              onChange(await invoke('import.installYtDlp'))
              toast(t('yt-dlp installed'), 'success')
            } catch (err) {
              toast(errorMessage(err), 'error')
            } finally {
              setBusy(false)
            }
          }}
        >
          {busy ? <span className="spinner" /> : <Icon name="import" size={13} />} {t('Install yt-dlp from GitHub')}
        </button>
      )}
    </div>
  )
}

function LinkImport({ tools }: { tools: ToolStatus | null }): ReactNode {
  const settings = useSettings()
  const [url, setUrl] = useState('')
  const [probing, setProbing] = useState(false)
  const [probe, setProbe] = useState<UrlProbe | null>(null)
  const [title, setTitle] = useState('')
  const [artist, setArtist] = useState('')
  const [album, setAlbum] = useState('')
  const [format, setFormat] = useState<AudioFormat>(settings.library.downloadFormat)
  const [quality, setQuality] = useState<AudioQuality>(settings.library.downloadQuality)
  const [folder, setFolder] = useState(settings.general.musicFolder)
  const [playlistId, setPlaylistId] = useState<number | null>(null)

  const fetchInfo = async () => {
    const u = url.trim()
    if (!u) return
    setProbing(true)
    setProbe(null)
    try {
      const p = await invoke('import.probeUrl', u)
      setProbe(p)
      setTitle(p.title)
      setArtist(p.artist)
      setAlbum(p.album)
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setProbing(false)
    }
  }

  const start = async () => {
    if (!probe) return
    try {
      void updateSettings({ library: { downloadFormat: format, downloadQuality: quality } })
      if (probe.kind === 'playlist') {
        for (const e of probe.entries) {
          await invoke('import.download', { url: e.url, kind: 'media', title: e.title, artist: '', album: album || probe.title, format, quality, folder, playlistId })
        }
        toast(t('{n} downloads queued', { n: probe.entries.length }), 'success')
      } else {
        await invoke('import.download', { url: probe.url, kind: probe.kind, title, artist, album, format, quality, folder, playlistId })
        toast(t('Download started'), 'success')
      }
      setProbe(null)
      setUrl('')
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const lossless = format === 'flac' || format === 'wav' || format === 'original'
  return (
    <section className="import-card">
      <h2 className="section-title">
        <Icon name="link" size={15} /> {t('From a link')}
      </h2>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault()
          void fetchInfo()
        }}
      >
        <input
          className="input"
          style={{ flex: 1, height: 34 }}
          placeholder={t('Paste a link to an audio file or a video page')}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onPaste={(e) => {
            const text = e.clipboardData.getData('text').trim()
            if (/^https?:\/\//i.test(text)) {
              e.preventDefault()
              setUrl(text)
              window.setTimeout(() => document.getElementById('probe-btn')?.click(), 0)
            }
          }}
        />
        <button id="probe-btn" type="submit" className="btn btn-primary btn-lg" disabled={!url.trim() || probing}>
          {probing ? <span className="spinner" /> : null} {t('Get info')}
        </button>
      </form>
      {probe && (
        <div className="probe">
          <div className="probe-head">
            {probe.thumbnail ? <img className="probe-thumb" src={probe.thumbnail} alt="" /> : <div className="probe-thumb placeholder"><Icon name="waveform" size={22} /></div>}
            <div className="col" style={{ gap: 3, minWidth: 0 }}>
              <strong className="ellipsis">{probe.title}</strong>
              <span className="muted ellipsis">
                {probe.kind === 'playlist'
                  ? t('Playlist · {n} items', { n: probe.entries.length })
                  : [probe.extractor, probe.durationMs ? formatTime(probe.durationMs) : null, probe.kind === 'direct' ? t('direct file') : null].filter(Boolean).join(' · ')}
              </span>
            </div>
          </div>
          {probe.kind !== 'playlist' && (
            <div className="form-grid">
              <div className="field">
                <label>{t('Title')}</label>
                <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
              </div>
              <div className="field">
                <label>{t('Artist')}</label>
                <input className="input" value={artist} onChange={(e) => setArtist(e.target.value)} />
              </div>
              <div className="field">
                <label>{t('Album')}</label>
                <input className="input" value={album} onChange={(e) => setAlbum(e.target.value)} />
              </div>
            </div>
          )}
          <div className="form-grid">
            <div className="field">
              <label>{t('Format')}</label>
              <Select value={format} onChange={setFormat} options={FORMAT_OPTIONS.map((o) => ({ ...o, label: t(o.label) }))} />
            </div>
            <div className="field">
              <label>{t('Quality')}</label>
              <Select value={quality} onChange={setQuality} disabled={lossless} options={QUALITY_OPTIONS.map((o) => ({ ...o, label: t(o.label) }))} />
            </div>
            <div className="field">
              <label>{t('Add to playlist')}</label>
              <PlaylistPicker value={playlistId} onChange={setPlaylistId} />
            </div>
          </div>
          <div className="field">
            <label>{t('Save to')}</label>
            <FolderField value={folder} onChange={setFolder} />
          </div>
          <div className="row">
            <span className="field-hint" style={{ flex: 1 }}>
              {t('Only download content you have the right to download. Resona doesn’t bypass DRM, paywalls or logins.')}
            </span>
            <button type="button" className="btn" onClick={() => setProbe(null)}>
              {t('Cancel')}
            </button>
            <button type="button" className="btn btn-primary" disabled={probe.kind !== 'direct' && !tools?.ytdlp.available} onClick={() => void start()}>
              <Icon name="import" size={14} /> {probe.kind === 'playlist' ? t('Download {n}', { n: probe.entries.length }) : t('Download')}
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

export async function importLocal(paths: string[], playlistId: number | null = null): Promise<void> {
  const s = getSettings()
  try {
    await invoke('import.local', {
      paths,
      mode: s.library.importMode,
      extractAudio: false,
      format: s.library.downloadFormat,
      quality: s.library.downloadQuality,
      folder: s.general.musicFolder,
      playlistId
    })
    toast(paths.length === 1 ? t('Importing 1 item…') : t('Importing {n} items…', { n: paths.length }))
  } catch (err) {
    toast(errorMessage(err), 'error')
  }
}

function LocalImport(): ReactNode {
  const settings = useSettings()
  const [mode, setMode] = useState(settings.library.importMode)
  const [extract, setExtract] = useState(false)
  const [playlistId, setPlaylistId] = useState<number | null>(null)
  const [folder, setFolder] = useState(settings.general.musicFolder)

  const run = async (paths: string[]) => {
    if (!paths.length) return
    try {
      await invoke('import.local', { paths, mode, extractAudio: extract, format: settings.library.downloadFormat, quality: settings.library.downloadQuality, folder, playlistId })
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  return (
    <section className="import-card">
      <h2 className="section-title">
        <Icon name="folder" size={15} /> {t('From this computer')}
      </h2>
      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn" onClick={async () => void run(await invoke('app.openDialog', { kind: 'media', multiple: true }))}>
          <Icon name="file" size={14} /> {t('Choose files…')}
        </button>
        <button type="button" className="btn" onClick={async () => void run(await invoke('app.openDialog', { kind: 'folder' }))}>
          <Icon name="folder" size={14} /> {t('Choose a folder…')}
        </button>
        <span className="faint">{t('or drop files anywhere in the window')}</span>
      </div>
      <div className="form-grid">
        <div className="field">
          <label>{t('Files')}</label>
          <Select
            value={mode}
            onChange={setMode}
            options={[
              { value: 'reference', label: t('Leave where they are') },
              { value: 'copy', label: t('Copy into the music folder') },
              { value: 'move', label: t('Move into the music folder') }
            ]}
          />
        </div>
        <div className="field">
          <label>{t('Video files')}</label>
          <Select
            value={extract ? 'extract' : 'keep'}
            onChange={(v) => setExtract(v === 'extract')}
            options={[
              { value: 'keep', label: t('Keep as video') },
              { value: 'extract', label: t('Extract the audio') }
            ]}
          />
        </div>
        <div className="field">
          <label>{t('Add to playlist')}</label>
          <PlaylistPicker value={playlistId} onChange={setPlaylistId} />
        </div>
      </div>
      {(mode !== 'reference' || extract) && (
        <div className="field">
          <label>{t('Music folder')}</label>
          <FolderField value={folder} onChange={setFolder} />
        </div>
      )}
    </section>
  )
}

function JobRow({ job }: { job: ImportJob }): ReactNode {
  const active = ACTIVE_STATUSES.has(job.status)
  const statusLabel: Record<ImportJob['status'], string> = {
    queued: t('Waiting'),
    probing: t('Reading info'),
    downloading: t('Downloading'),
    processing: t('Converting'),
    importing: t('Adding to library'),
    done: t('Done'),
    error: t('Failed'),
    canceled: t('Canceled')
  }
  return (
    <div className={`job ${job.status}`}>
      <Icon name={job.kind === 'url' ? 'link' : 'file'} size={14} />
      <div className="col" style={{ gap: 4, flex: 1, minWidth: 0 }}>
        <div className="row" style={{ gap: 8 }}>
          <span className="ellipsis" style={{ fontWeight: 500 }} title={job.source}>
            {job.label}
          </span>
          <span className="spacer" />
          <span className={`badge ${job.status === 'error' ? 'danger' : job.status === 'done' ? 'accent' : ''}`}>{statusLabel[job.status]}</span>
        </div>
        {active && <Progress value={Math.max(0, job.progress)} indeterminate={job.progress < 0 || job.status === 'queued'} />}
        {(job.message || (active && (job.speed || job.eta))) && (
          <span className={`field-hint ${job.status === 'error' ? 'danger-text' : ''}`}>
            {job.message ?? [job.speed, job.eta ? t('{eta} left', { eta: job.eta }) : null].filter(Boolean).join(' · ')}
          </span>
        )}
      </div>
      {active ? (
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => void invoke('import.cancel', job.id)}>
          {t('Cancel')}
        </button>
      ) : job.status === 'done' && job.trackIds.length ? (
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => navigate({ view: 'recent' })}>
          {t('Show')}
        </button>
      ) : null}
    </div>
  )
}

export function ImportView(): ReactNode {
  const jobs = useImportJobs((s) => s.jobs)
  const [tools, setTools] = useState<ToolStatus | null>(null)
  useEffect(() => {
    void useImportJobs.getState().load()
    void invoke('import.tools').then(setTools).catch(() => undefined)
  }, [])
  const finished = jobs.filter((j) => !ACTIVE_STATUSES.has(j.status)).length
  return (
    <View>
      <ViewHeader title={t('Import')} meta={t('Add music from links, files or folders')} />
      <div className="view-pad import">
        <ToolsNotice tools={tools} onChange={setTools} />
        <LinkImport tools={tools} />
        <LocalImport />
        <section className="import-card">
          <h2 className="section-title row">
            <Icon name="import" size={15} /> {t('Activity')}
            <span className="spacer" />
            {finished > 0 && (
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => void invoke('import.clearFinished').then(() => useImportJobs.getState().load())}>
                {t('Clear finished')}
              </button>
            )}
          </h2>
          {jobs.length === 0 ? <p className="faint">{t('Imports and downloads appear here.')}</p> : jobs.map((j) => <JobRow key={j.id} job={j} />)}
        </section>
      </div>
    </View>
  )
}
