import { useEffect, useState, type ReactNode } from 'react'
import { Dialog } from '../components/overlays'
import { Icon } from '../components/Icon'
import { invoke } from '../lib/api'
import { getTrack } from '../state/library'
import { useSettings } from '../state/settings'
import { errorMessage, toast } from '../state/ui'
import { t } from '../i18n'

export function LyricsDialog({ trackId, onClose }: { trackId: number; onClose: () => void }): ReactNode {
  const settings = useSettings()
  const track = getTrack(trackId)
  const [text, setText] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    void invoke('library.getLyrics', trackId)
      .then((l) => alive && setText(l?.text ?? ''))
      .catch(() => alive && setText(''))
    return () => {
      alive = false
    }
  }, [trackId])

  const search = async () => {
    setBusy(true)
    try {
      const l = await invoke('library.searchLyricsOnline', trackId)
      if (l) {
        setText(l.text)
        toast(l.synced ? t('Found synced lyrics on LRCLIB') : t('Found lyrics on LRCLIB'), 'success')
      } else toast(t('No lyrics found online for this track'))
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  const save = async () => {
    try {
      await invoke('library.saveLyrics', trackId, text ?? '')
      toast(text?.trim() ? t('Lyrics saved') : t('Lyrics removed'), 'success')
      onClose()
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const loadFile = async () => {
    const [file] = await invoke('app.openDialog', { kind: 'lyrics' })
    if (!file) return
    try {
      setText(await invoke('library.readLyricsFile', file))
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  return (
    <Dialog
      title={t('Lyrics — {title}', { title: track?.title ?? '' })}
      icon="lyrics"
      size="wide"
      onClose={onClose}
      footer={
        <>
          {settings.privacy.onlineLyrics && (
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void search()}>
              {busy ? <span className="spinner" /> : <Icon name="globe" size={14} />} {t('Search LRCLIB')}
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={() => void loadFile()}>
            <Icon name="file" size={14} /> {t('Open .lrc file…')}
          </button>
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={text === null} onClick={() => void save()}>
            {t('Save')}
          </button>
        </>
      }
    >
      <textarea
        className="textarea mono"
        style={{ minHeight: 320, fontSize: 12.5 }}
        value={text ?? ''}
        disabled={text === null}
        placeholder={t('Paste plain lyrics, or synced lyrics in LRC format ([mm:ss.xx] line).')}
        onChange={(e) => setText(e.target.value)}
        spellCheck={false}
      />
      <p className="field-hint">{t('Lines with [mm:ss.xx] timestamps are shown in sync with playback.')}</p>
    </Dialog>
  )
}
