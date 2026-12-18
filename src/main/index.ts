import { app, session } from 'electron'
import { existsSync, promises as fs } from 'node:fs'
import { join } from 'node:path'
import { isMediaFile } from '@shared/formats'
import { openDatabase, db } from './db/database'
import { installIpc, sendTo } from './ipc'
import { paths } from './paths'
import { installProtocol, registerSchemePrivileges } from './protocol'
import { onSettingsChanged, registerSettingsIpc, settings } from './settings'
import { registerLibraryIpc, purgeExpiredDeletions, autoFetchMissingArtwork } from './library/library-ipc'
import { registerPlaylistIpc, seedSmartPlaylists } from './playlists/playlists'
import { registerStatsIpc } from './stats/stats'
import { registerImportIpc } from './import/importer'
import { registerAppIpc, applyPendingRestore } from './system/app-ipc'
import { createTray, destroyTray } from './system/tray'
import { applyGlobalShortcuts, releaseGlobalShortcuts } from './system/shortcuts'
import { invalidateToolCache } from './system/tools'
import { analysisQueue } from './audio/analysis'
import { addOrUpdateFile, checkMissing, scanner, startWatching, stopWatching } from './library/scanner'
import { tracksByIds } from './library/repo'
import { broadcast } from './ipc'
import { createMainWindow, getMainWindow, setQuitting, showMainWindow } from './windows'

// A separate data folder (portable installs, testing) — must be set before anything reads app paths.
if (process.env.RESONA_USER_DATA) app.setPath('userData', process.env.RESONA_USER_DATA)

registerSchemePrivileges()
app.setAppUserModelId('app.resona.player')
// The Windows media flyout (SMTC) and hardware media keys come from Chromium's Media Session support.
app.commandLine.appendSwitch('enable-features', 'HardwareMediaKeyHandling,MediaSessionService')

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    showMainWindow()
    void openFilesFromArgv(argv.slice(1))
  })
  void app.whenReady().then(bootstrap)
}

let rendererReady = false
let pendingOpen: string[] = []

async function openFilesFromArgv(args: string[]): Promise<void> {
  const files = args.filter((a) => !a.startsWith('-') && isMediaFile(a) && existsSync(a))
  if (!files.length) return
  const ids: number[] = []
  for (const f of files) {
    const r = await addOrUpdateFile(f, { explicit: true })
    if (r) ids.push(r.id)
  }
  if (ids.length) {
    broadcast('library.changed', { upserted: tracksByIds(ids), removed: [] })
    analysisQueue.enqueue(ids, true)
  }
  if (rendererReady) sendTo(getMainWindow(), 'app.openFiles', { paths: files })
  else pendingOpen.push(...files)
}

async function cleanTemp(): Promise<void> {
  try {
    const cutoff = Date.now() - 24 * 3600 * 1000
    for (const name of await fs.readdir(paths().temp)) {
      const p = join(paths().temp, name)
      const st = await fs.stat(p).catch(() => null)
      if (st && st.mtimeMs < cutoff) await fs.rm(p, { recursive: true, force: true })
    }
  } catch {
    /* ignore */
  }
}

function installPermissions(): void {
  const ses = session.defaultSession
  // Device labels for the output-device picker; never microphone/camera capture.
  ses.setPermissionCheckHandler((_wc, permission) => permission === 'media' || permission === 'speaker-selection' || permission === 'fullscreen')
  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === 'speaker-selection' || permission === 'fullscreen')
  })
}

async function bootstrap(): Promise<void> {
  applyPendingRestore()
  openDatabase(paths().database)
  installPermissions()
  installProtocol(join(__dirname, '../renderer'))
  installIpc()
  registerSettingsIpc()
  registerLibraryIpc()
  registerPlaylistIpc()
  registerStatsIpc()
  registerImportIpc()
  registerAppIpc()
  seedSmartPlaylists()

  onSettingsChanged((next, prev) => {
    if (next.general.globalShortcuts !== prev.general.globalShortcuts) applyGlobalShortcuts()
    if (next.library.autoScan !== prev.library.autoScan) {
      if (next.library.autoScan) startWatching()
      else stopWatching()
    }
    if (next.library.analyzeLoudness !== prev.library.analyzeLoudness) {
      if (next.library.analyzeLoudness) analysisQueue.enqueueUnanalysed()
      else analysisQueue.clear()
    }
    if (next.library.ffmpegPath !== prev.library.ffmpegPath || next.library.ytdlpPath !== prev.library.ytdlpPath) {
      invalidateToolCache()
      if (next.library.analyzeLoudness) analysisQueue.enqueueUnanalysed()
    }
    if (next.library.fetchArtworkOnline && !prev.library.fetchArtworkOnline) void autoFetchMissingArtwork()
  })

  const win = createMainWindow()
  win.webContents.on('did-finish-load', () => {
    rendererReady = true
    if (pendingOpen.length) {
      sendTo(win, 'app.openFiles', { paths: pendingOpen })
      pendingOpen = []
    }
  })
  win.webContents.on('did-start-loading', () => {
    rendererReady = false
  })
  createTray()
  applyGlobalShortcuts()
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: settings().general.openAtLogin })

  void openFilesFromArgv(process.argv.slice(app.isPackaged ? 1 : 2))

  // Background housekeeping once the window is up.
  setTimeout(() => {
    void (async () => {
      await cleanTemp()
      await purgeExpiredDeletions().catch((e) => console.error('[startup] purge failed', e))
      startWatching()
      if (settings().library.scanOnStartup && db().get('SELECT 1 AS x FROM library_folders LIMIT 1')) {
        await scanner.scanAll()
      } else {
        analysisQueue.enqueueUnanalysed()
      }
      await checkMissing().catch(() => undefined)
      await autoFetchMissingArtwork().catch(() => undefined)
    })()
  }, 2500)
}

app.on('before-quit', () => {
  setQuitting()
})

app.on('will-quit', () => {
  releaseGlobalShortcuts()
  destroyTray()
  stopWatching()
  analysisQueue.clear()
  try {
    db().close()
  } catch {
    /* already closed */
  }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
