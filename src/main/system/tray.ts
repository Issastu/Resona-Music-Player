import { app, Menu, Tray, nativeImage, nativeTheme } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { PlayerCommand, PlayerSnapshot } from '@shared/types'
import { sendTo } from '../ipc'
import { getMainWindow, openMiniPlayer, setQuitting, showMainWindow } from '../windows'

let tray: Tray | null = null
let lastKey = ''
/** True when the Windows taskbar is light, so the tray needs the dark ("ink") glyph. */
let taskbarLight = false

/**
 * The taskbar has its own light/dark setting, separate from the apps' one that nativeTheme reports,
 * so it is read from the registry. Missing key (older Windows) means a dark taskbar.
 */
function readTaskbarLight(): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(!nativeTheme.shouldUseDarkColors)
  return new Promise((resolve) => {
    execFile(
      'reg',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize', '/v', 'SystemUsesLightTheme'],
      { windowsHide: true, timeout: 3000 },
      (err, stdout) => resolve(!err && /SystemUsesLightTheme\s+REG_DWORD\s+0x0*1\b/i.test(stdout))
    )
  })
}

async function refreshIcon(): Promise<void> {
  const light = await readTaskbarLight()
  if (light === taskbarLight || !tray) return
  taskbarLight = light
  tray.setImage(trayIcon())
}

function trayIcon(): Electron.NativeImage {
  const roots = [process.resourcesPath ?? '', join(app.getAppPath(), 'build')]
  const names = taskbarLight ? ['tray-32-ink.png', 'tray-16-ink.png'] : ['tray-32.png', 'tray-16.png']
  for (const root of roots) {
    for (const name of [...names, 'icon.png']) {
      const p = join(root, name)
      if (existsSync(p)) {
        const img = nativeImage.createFromPath(p)
        if (!img.isEmpty()) return img.resize({ width: 16, height: 16, quality: 'best' })
      }
    }
  }
  return nativeImage.createEmpty()
}

function command(cmd: PlayerCommand): void {
  sendTo(getMainWindow(), 'player.command', cmd)
}

function buildMenu(s: PlayerSnapshot | null): Menu {
  const label = s?.track ? `${s.track.title}${s.track.artist ? ` — ${s.track.artist}` : ''}` : 'Nothing playing'
  return Menu.buildFromTemplate([
    { label: label.length > 60 ? label.slice(0, 57) + '…' : label, enabled: false },
    { type: 'separator' },
    { label: s?.playing ? 'Pause' : 'Play', enabled: Boolean(s?.track), click: () => command({ type: 'toggle' }) },
    { label: 'Next', enabled: Boolean(s?.hasNext), click: () => command({ type: 'next' }) },
    { label: 'Previous', enabled: Boolean(s?.track), click: () => command({ type: 'previous' }) },
    { type: 'separator' },
    { label: 'Show Resona', click: () => showMainWindow() },
    { label: 'Mini player', click: () => openMiniPlayer() },
    { type: 'separator' },
    {
      label: 'Quit Resona',
      click: () => {
        setQuitting()
        app.quit()
      }
    }
  ])
}

export function createTray(): void {
  if (tray) return
  tray = new Tray(trayIcon())
  tray.setToolTip('Resona')
  tray.setContextMenu(buildMenu(null))
  tray.on('click', () => showMainWindow())
  void refreshIcon()
  // Fires when the Windows colour settings change, the taskbar's included.
  nativeTheme.on('updated', () => void refreshIcon())
}

export function updateTray(s: PlayerSnapshot): void {
  if (!tray) return
  const key = `${s.track?.id ?? ''}|${s.playing}|${s.hasNext}`
  if (key === lastKey) return
  lastKey = key
  tray.setContextMenu(buildMenu(s))
  tray.setToolTip(s.track ? `${s.track.title}${s.track.artist ? ` — ${s.track.artist}` : ''}` : 'Resona')
}

export function destroyTray(): void {
  tray?.destroy()
  tray = null
}
