import { useMemo, useState, type ReactNode } from 'react'
import type { MetadataPatch, Track } from '@shared/types'
import { Dialog } from '../components/overlays'
import { Artwork } from '../components/ui'
import { Icon } from '../components/Icon'
import { invoke } from '../lib/api'
import { codecLabel, formatBytes, formatDateTime, formatDuration } from '../lib/format'
import { getTrack } from '../state/library'
import { useSettings } from '../state/settings'
import { errorMessage, toast } from '../state/ui'
import { t } from '../i18n'
import { chooseArtwork, fetchArtwork } from '../actions/tracks'
import { useLibrary } from '../state/library'

type TextField = 'title' | 'artist' | 'album' | 'albumArtist' | 'genre'
type NumField = 'year' | 'trackNo' | 'discNo'

const TEXT_FIELDS: { key: TextField; label: string }[] = [
  { key: 'title', label: 'Title' },
  { key: 'artist', label: 'Artist' },
  { key: 'album', label: 'Album' },
  { key: 'albumArtist', label: 'Album artist' },
  { key: 'genre', label: 'Genre' }
]

const NUM_FIELDS: { key: NumField; label: string }[] = [
  { key: 'year', label: 'Year' },
  { key: 'trackNo', label: 'Track' },
  { key: 'discNo', label: 'Disc' }
]

function common<T>(tracks: Track[], get: (t: Track) => T): { value: T | null; mixed: boolean } {
  if (!tracks.length) return { value: null, mixed: false }
  const first = get(tracks[0])
  const mixed = tracks.some((x) => get(x) !== first)
  return { value: mixed ? null : first, mixed }
}

export function MetadataDialog({ trackIds, onClose }: { trackIds: number[]; onClose: () => void }): ReactNode {
  const settings = useSettings()
  useLibrary((s) => s.version) // re-render when artwork changes
  const tracks = useMemo(() => trackIds.map((id) => getTrack(id)).filter((x): x is Track => Boolean(x)), [trackIds])
  const single = tracks.length === 1 ? tracks[0] : null
  const initial = useMemo(() => {
    const o: Record<string, { value: string; mixed: boolean }> = {}
    for (const f of TEXT_FIELDS) {
      const c = common(tracks, (x) => (f.key === 'title' && tracks.length > 1 ? '' : x[f.key]))
      o[f.key] = { value: c.value ?? '', mixed: c.mixed }
    }
    for (const f of NUM_FIELDS) {
      const c = common(tracks, (x) => x[f.key])
      o[f.key] = { value: c.value == null ? '' : String(c.value), mixed: c.mixed }
    }
    return o
  }, [tracks])
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(initial).map(([k, v]) => [k, v.value])))
  const [touched, setTouched] = useState<Set<string>>(new Set())
  const [saving, setSaving] = useState(false)

  const set = (k: string, v: string) => {
    setDraft((d) => ({ ...d, [k]: v }))
    setTouched((s) => new Set(s).add(k))
  }

  const save = async () => {
    const patch: MetadataPatch = {}
    for (const f of TEXT_FIELDS) {
      if (!touched.has(f.key)) continue
      if (f.key === 'title' && tracks.length > 1) continue
      const v = draft[f.key].trim()
      if (f.key === 'title' && !v) continue
      patch[f.key] = v
    }
    for (const f of NUM_FIELDS) {
      if (!touched.has(f.key)) continue
      const raw = draft[f.key].trim()
      const n = raw === '' ? null : Number.parseInt(raw, 10)
      patch[f.key] = n === null || Number.isNaN(n) ? null : n
    }
    if (!Object.keys(patch).length) {
      onClose()
      return
    }
    setSaving(true)
    try {
      const r = await invoke('library.updateMetadata', tracks.map((x) => x.id), patch)
      if (r.fileErrors.length) toast(t('Saved in Resona. Tags could not be written to {n} file(s): {e}', { n: r.fileErrors.length, e: r.fileErrors[0] }), 'error')
      else toast(r.updated === 1 ? t('Track info saved') : t('Saved info for {n} tracks', { n: r.updated }), 'success')
      onClose()
    } catch (err) {
      toast(errorMessage(err), 'error')
      setSaving(false)
    }
  }

  return (
    <Dialog
      title={single ? t('Edit info') : t('Edit info for {n} tracks', { n: tracks.length })}
      size="wide"
      onClose={onClose}
      footer={
        <>
          <span className="field-hint" style={{ marginRight: 'auto' }}>
            {settings.library.writeTagsToFiles ? t('Changes are also written to the files’ tags.') : t('Changes are stored in Resona; files are not modified.')}
          </span>
          <button type="button" className="btn" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void save()}>
            {t('Save')}
          </button>
        </>
      }
    >
      <div className="meta-dialog">
        <div className="meta-art">
          <Artwork id={tracks[0]?.artworkId} size={168} large />
          <div className="col" style={{ gap: 4 }}>
            <button type="button" className="btn btn-sm" onClick={() => void chooseArtwork(trackIds)}>
              <Icon name="image" size={14} /> {t('Choose image…')}
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => void fetchArtwork(trackIds)}>
              <Icon name="globe" size={14} /> {t('Find online')}
            </button>
          </div>
        </div>
        <form
          className="meta-fields"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          {TEXT_FIELDS.map((f) =>
            f.key === 'title' && tracks.length > 1 ? null : (
              <div className="field" key={f.key}>
                <label htmlFor={`meta-${f.key}`}>{t(f.label)}</label>
                <input
                  id={`meta-${f.key}`}
                  className="input"
                  value={draft[f.key]}
                  placeholder={initial[f.key].mixed && !touched.has(f.key) ? t('Multiple values') : ''}
                  onChange={(e) => set(f.key, e.target.value)}
                />
              </div>
            )
          )}
          <div className="meta-nums">
            {NUM_FIELDS.map((f) => (
              <div className="field" key={f.key}>
                <label htmlFor={`meta-${f.key}`}>{t(f.label)}</label>
                <input
                  id={`meta-${f.key}`}
                  className="input num"
                  inputMode="numeric"
                  value={draft[f.key]}
                  placeholder={initial[f.key].mixed && !touched.has(f.key) ? t('Mixed') : ''}
                  onChange={(e) => set(f.key, e.target.value.replace(/[^\d]/g, '').slice(0, 4))}
                />
              </div>
            ))}
          </div>
          <button type="submit" hidden />
        </form>
      </div>
      {single && (
        <dl className="meta-facts selectable">
          <dt>{t('File')}</dt>
          <dd className="mono" title={single.path}>
            {single.path}
          </dd>
          <dt>{t('Format')}</dt>
          <dd>
            {codecLabel(single.codec, single.container)}
            {single.sampleRate ? ` · ${(single.sampleRate / 1000).toFixed(1)} kHz` : ''}
            {single.bitDepth ? ` · ${single.bitDepth}-bit` : ''}
            {single.bitrate ? ` · ${Math.round(single.bitrate / 1000)} kbps` : ''}
            {single.channels ? ` · ${single.channels === 1 ? t('mono') : single.channels === 2 ? t('stereo') : t('{n} ch', { n: single.channels })}` : ''}
          </dd>
          <dt>{t('Length')}</dt>
          <dd>
            {formatDuration(single.durationMs)} · {formatBytes(single.fileSize)}
          </dd>
          <dt>{t('Added')}</dt>
          <dd>{formatDateTime(single.addedAt)}</dd>
          {single.sourceUrl && (
            <>
              <dt>{t('Source')}</dt>
              <dd className="ellipsis">{single.sourceUrl}</dd>
            </>
          )}
        </dl>
      )}
    </Dialog>
  )
}
