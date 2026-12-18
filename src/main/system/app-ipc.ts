import { app, BrowserWindow, dialog, ipcMain, Notification, nativeImage, shell, systemPreferences } from 'electron'
import { DatabaseSync } from 'node:sqlite'
import { copyFileSync, existsSync, promises as fs, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MEDIA_EXTENSIONS, VIDEO_EXTENSIONS, AUDIO_EXTENSIONS } from '@shared/formats'
import type { OpenDialogOptions, SavedSession } from '@shared/types'
import { SYNC_SAVE_CHANNEL } from '@shared/ipc'
import { db } from '../db/database'
import { handle, handleWithEvent, onSend, sendTo } from '../ipc'
import { paths } from '../paths'
import { getAppState, setAppState, settings } from '../settings'
import { artworkCacheUsage, artworkFile, pruneArtwork } from '../library/artwork'
import {
  closeMiniPlayer,
  getMainWindow,
  getMiniWindow,
  openMiniPlayer,
  setLastSnapshot,
  setMiniAlwaysOnTop,
  showMainWindow,
  setQuitting
} from '../windows'
import { updateTray } from './tray'

const RESTORE_MARKER = (): string => join(paths().userData, 'restore-pending.json')

/** Called before the database is opened: applies a restore that the user confirmed in the previous run. */
export function applyPendingRestore(): void {
  const marker = RESTORE_MARKER()
  if (!existsSync(marker)) return
  try {
    const { file } = JSON.parse(readFileSync(marker, 'utf8')) as { file: string }
    if (file && existsSync(file)) {
      const target = paths().database
      if (existsSync(target)) copyFileSync(target, `${target}.before-restore`)
      for (const suffix of ['-wal', '-shm']) rmSync(target + suffix, { force: true })
      copyFileSync(file, target)
    }
  } catch (err) {
    console.error('[restore] failed', err)
  } finally {
    rmSync(marker, { force: true })
  }
}

function dialogFilters(kind: OpenDialogOptions['kind']): Electron.FileFilter[] {
  switch (kind) {
    case 'audio':
      return [{ name: 'Audio', extensions: [...AUDIO_EXTENSIONS] }]
    case 'media':
      return [
        { name: 'Audio and video', extensions: [...MEDIA_EXTENSIONS] },
        { name: 'Video', extensions: [...VIDEO_EXTENSIONS] }
      ]
    case 'image':
      return [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }]
    case 'playlist':
      return [{ name: 'Playlists', extensions: ['m3u', 'm3u8', 'json'] }]
    case 'backup':
      return [{ name: 'Resona backup', extensions: ['resonabackup'] }]
    case 'lyrics':
      return [{ name: 'Lyrics', extensions: ['lrc', 'txt'] }]
    case 'executable':
      return process.platform === 'win32' ? [{ name: 'Programs', extensions: ['exe'] }] : []
    default:
      return []
  }
}

function senderWindow(event: Electron.IpcMainInvokeEvent): BrowserWindow | undefined {
  return BrowserWindow.fromWebContents(event.sender) ?? undefined
}

function validateBackup(file: string): string | null {
  let probe: DatabaseSync | null = null
  try {
    probe = new DatabaseSync(file, { readOnly: true })
    const version = (probe.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
    const tables = new Set(
      (probe.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name)
    )
    if (!tables.has('tracks') || !tables.has('playlists') || !tables.has('plays')) return 'This file is not a Resona backup.'
    if (version > db().schemaVersion) return 'This backup was made by a newer version of Resona.'
    return null
  } catch {
    return 'This file is not a Resona backup.'
  } finally {
    probe?.close()
  }
}

export function registerAppIpc(): void {
  handle('app.info', () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    platform: process.platform,
    userData: paths().userData,
    dbPath: paths().database,
    defaultMusicFolder: paths().defaultMusicFolder,
    isPackaged: app.isPackaged
  }))

  handleWithEvent('app.openDialog', async (event, opts) => {
    const props: Electron.OpenDialogOptions['properties'] =
      opts.kind === 'folder' ? ['openDirectory', 'createDirectory'] : ['openFile']
    if (opts.multiple) props.push('multiSelections')
    const win = senderWindow(event)
    const options: Electron.OpenDialogOptions = { title: opts.title, properties: props, filters: dialogFilters(opts.kind) }
    const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    return res.canceled ? [] : res.filePaths
  })

  handleWithEvent('app.saveDialog', async (event, opts) => {
    const win = senderWindow(event)
    const options: Electron.SaveDialogOptions = { title: opts.title, defaultPath: opts.defaultName, filters: dialogFilters(opts.kind) }
    const res = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    return res.canceled || !res.filePath ? null : res.filePath
  })

  handle('app.showItemInFolder', (path) => shell.showItemInFolder(path))
  handle('app.openPath', async (path) => {
    // Only folders: never let the renderer launch arbitrary files.
    const st = await fs.stat(path).catch(() => null)
    if (st?.isDirectory()) await shell.openPath(path)
  })

  handle('app.dataUsage', async () => {
    const dbStat = await fs.stat(paths().database).catch(() => null)
    const wal = await fs.stat(paths().database + '-wal').catch(() => null)
    const art = await artworkCacheUsage()
    return {
      databaseBytes: (dbStat?.size ?? 0) + (wal?.size ?? 0),
      artworkBytes: art.bytes,
      artworkFiles: art.files,
      plays: db().get<{ n: number }>('SELECT COUNT(*) AS n FROM plays')?.n ?? 0,
      tracks: db().get<{ n: number }>('SELECT COUNT(*) AS n FROM tracks')?.n ?? 0
    }
  })

  handle('app.clearArtworkCache', async () => {
    const referenced = new Set(
      db()
        .all<{ artwork_id: string }>('SELECT DISTINCT artwork_id FROM tracks WHERE artwork_id IS NOT NULL')
        .map((r) => r.artwork_id)
    )
    await pruneArtwork(referenced)
  })

  handleWithEvent('app.backup', async (event) => {
    const win = senderWindow(event)
    const stamp = new Date().toISOString().slice(0, 10)
    const options: Electron.SaveDialogOptions = {
      title: 'Back up Resona',
      defaultPath: join(app.getPath('documents'), `Resona-backup-${stamp}.resonabackup`),
      filters: dialogFilters('backup')
    }
    const res = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (res.canceled || !res.filePath) return null
    const tmp = join(paths().temp, `backup-${Date.now()}.db`)
    db().backupTo(tmp)
    await fs.copyFile(tmp, res.filePath)
    await fs.rm(tmp, { force: true })
    return res.filePath
  })

  handleWithEvent('app.restore', async (event) => {
    const win = senderWindow(event)
    const options: Electron.OpenDialogOptions = { title: 'Restore a Resona backup', properties: ['openFile'], filters: dialogFilters('backup') }
    const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (res.canceled || !res.filePaths[0]) return { ok: false, message: '' }
    const file = res.filePaths[0]
    const problem = validateBackup(file)
    if (problem) return { ok: false, message: problem }
    const staged = join(paths().temp, 'restore.db')
    await fs.copyFile(file, staged)
    writeFileSync(RESTORE_MARKER(), JSON.stringify({ file: staged }))
    setTimeout(() => {
      setQuitting()
      app.relaunch()
      app.quit()
    }, 300)
    return { ok: true, message: 'Resona will restart to restore your backup.' }
  })

  handle('app.audioDevicesPermission', () => {
    if (process.platform !== 'darwin') return true
    return systemPreferences.getMediaAccessStatus('microphone') === 'granted'
  })

  handle('app.notifyTrack', (info) => {
    if (!settings().general.notifications || !Notification.isSupported()) return
    const main = getMainWindow()
    if (main?.isFocused() || getMiniWindow()?.isFocused()) return
    const icon = info.artworkId && existsSync(artworkFile(info.artworkId, 'sm')) ? nativeImage.createFromPath(artworkFile(info.artworkId, 'sm')) : undefined
    const n = new Notification({
      title: info.title,
      body: [info.artist, info.album].filter(Boolean).join(' — '),
      icon,
      silent: true
    })
    n.on('click', () => showMainWindow())
    n.show()
  })

  handle('app.setMiniPlayer', (open) => (open ? openMiniPlayer() : closeMiniPlayer()))
  handle('app.setMiniAlwaysOnTop', (onTop) => setMiniAlwaysOnTop(onTop))
  handle('app.showMainWindow', () => {
    if (getMiniWindow()) closeMiniPlayer()
    else showMainWindow()
  })
  handle('app.quit', () => {
    setQuitting()
    app.quit()
  })
  handleWithEvent('app.setTitleBarTheme', (event, theme) => {
    const win = senderWindow(event)
    if (win && win === getMainWindow()) {
      try {
        win.setTitleBarOverlay({ color: theme.background, symbolColor: theme.symbols, height: 40 })
        win.setBackgroundColor(theme.background)
      } catch {
        /* overlay not supported on this platform */
      }
    }
  })
  handle('app.setProgressBar', (progress) => {
    getMainWindow()?.setProgressBar(progress < 0 ? -1 : Math.min(1, progress), { mode: progress < 0 ? 'none' : 'normal' })
  })

  /* session & ui state */
  handle('state.getSession', () => getAppState<SavedSession>('session'))
  handle('state.saveSession', (s) => setAppState('session', s))
  handle('state.getUi', () => getAppState<Record<string, unknown>>('ui') ?? {})
  handle('state.saveUi', (ui) => setAppState('ui', ui))
  ipcMain.on(SYNC_SAVE_CHANNEL, (event, session: SavedSession) => {
    try {
      setAppState('session', session)
    } catch (err) {
      console.error('[session] sync save failed', err)
    }
    event.returnValue = true
  })

  /* player relay: main window ⇄ mini player / tray */
  onSend('player.snapshot', (snapshot) => {
    setLastSnapshot(snapshot)
    sendTo(getMiniWindow(), 'player.snapshot', snapshot)
    updateTray(snapshot)
  })
  onSend('player.command', (cmd) => {
    sendTo(getMainWindow(), 'player.command', cmd)
  })
}
