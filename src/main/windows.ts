import { app, BrowserWindow, screen, shell, type Rectangle } from 'electron'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import type { PlayerSnapshot } from '@shared/types'
import { getAppState, setAppState, settings } from './settings'
import { sendTo } from './ipc'

let mainWindow: BrowserWindow | null = null
let miniWindow: BrowserWindow | null = null
let quitting = false
let lastSnapshot: PlayerSnapshot | null = null

export const isQuitting = (): boolean => quitting
export const setQuitting = (): void => {
  quitting = true
}
export const getMainWindow = (): BrowserWindow | null => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null)
export const getMiniWindow = (): BrowserWindow | null => (miniWindow && !miniWindow.isDestroyed() ? miniWindow : null)

export function setLastSnapshot(s: PlayerSnapshot): void {
  lastSnapshot = s
}
export function getLastSnapshot(): PlayerSnapshot | null {
  return lastSnapshot
}

function iconPath(): string | undefined {
  const candidates = [join(process.resourcesPath ?? '', 'icon.png'), join(app.getAppPath(), 'build', 'icon.png')]
  return candidates.find((p) => existsSync(p))
}

function rendererUrl(page: 'index' | 'mini'): { url: string } {
  const dev = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && dev) return { url: `${dev}/${page}.html` }
  return { url: `resona://app/${page}.html` }
}

interface WindowState {
  bounds: Rectangle
  maximized: boolean
}

function visibleOnSomeDisplay(b: Rectangle): boolean {
  return screen.getAllDisplays().some((d) => {
    const a = d.workArea
    return b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 80
  })
}

const secureWebPreferences = (): Electron.WebPreferences => ({
  preload: join(__dirname, '../preload/index.js'),
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  webSecurity: true,
  spellcheck: false,
  backgroundThrottling: false,
  autoplayPolicy: 'no-user-gesture-required'
})

function hardenNavigation(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    const allowed = url.startsWith('resona://app/') || (process.env['ELECTRON_RENDERER_URL'] && url.startsWith(process.env['ELECTRON_RENDERER_URL']))
    if (!allowed) event.preventDefault()
  })
}

export function createMainWindow(): BrowserWindow {
  const saved = getAppState<WindowState>('mainWindow')
  const bounds = saved && visibleOnSomeDisplay(saved.bounds) ? saved.bounds : { width: 1360, height: 860, x: undefined, y: undefined }
  const dark = settings().interface.theme !== 'light'
  const win = new BrowserWindow({
    ...bounds,
    minWidth: 920,
    minHeight: 600,
    show: false,
    backgroundColor: dark ? '#0D0E10' : '#F4F3F0',
    title: 'Resona',
    icon: iconPath(),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: dark ? '#0D0E10' : '#F4F3F0', symbolColor: dark ? '#A9ABB0' : '#4A4D55', height: 40 },
    webPreferences: secureWebPreferences()
  })
  mainWindow = win
  hardenNavigation(win)
  if (saved?.maximized) win.maximize()

  win.once('ready-to-show', () => {
    win.show()
  })

  const saveState = () => {
    if (win.isDestroyed() || win.isMinimized()) return
    setAppState('mainWindow', { bounds: win.isMaximized() ? (getAppState<WindowState>('mainWindow')?.bounds ?? win.getBounds()) : win.getBounds(), maximized: win.isMaximized() })
  }
  let saveTimer: NodeJS.Timeout | null = null
  const scheduleSave = () => {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(saveState, 400)
  }
  win.on('resize', scheduleSave)
  win.on('move', scheduleSave)
  win.on('maximize', scheduleSave)
  win.on('unmaximize', scheduleSave)

  const emitWindowState = () =>
    sendTo(win, 'app.windowState', { focused: win.isFocused(), visible: win.isVisible() && !win.isMinimized(), maximized: win.isMaximized() })
  for (const ev of ['focus', 'blur', 'show', 'hide', 'minimize', 'restore', 'maximize', 'unmaximize'] as const) {
    win.on(ev as 'focus', emitWindowState)
  }

  win.on('close', (event) => {
    saveState()
    if (!quitting && settings().general.closeToTray) {
      event.preventDefault()
      win.hide()
    }
  })
  win.on('closed', () => {
    mainWindow = null
    if (!quitting) {
      setQuitting()
      app.quit()
    }
  })

  void win.loadURL(rendererUrl('index').url)
  return win
}

export function showMainWindow(): void {
  const win = getMainWindow()
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

export function openMiniPlayer(): void {
  const existing = getMiniWindow()
  if (existing) {
    existing.show()
    existing.focus()
    return
  }
  const pos = getAppState<{ x: number; y: number }>('miniWindow')
  const display = screen.getPrimaryDisplay().workArea
  const width = 420
  const height = 132
  const at =
    pos && visibleOnSomeDisplay({ x: pos.x, y: pos.y, width, height })
      ? pos
      : { x: display.x + display.width - width - 24, y: display.y + display.height - height - 24 }
  const dark = settings().interface.theme !== 'light'
  const win = new BrowserWindow({
    width,
    height,
    x: at.x,
    y: at.y,
    frame: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    title: 'Resona mini player',
    icon: iconPath(),
    backgroundColor: dark ? '#111214' : '#F4F3F0',
    alwaysOnTop: settings().interface.miniAlwaysOnTop,
    skipTaskbar: false,
    webPreferences: secureWebPreferences()
  })
  miniWindow = win
  hardenNavigation(win)
  win.once('ready-to-show', () => win.show())
  win.webContents.on('did-finish-load', () => {
    if (lastSnapshot) sendTo(win, 'player.snapshot', lastSnapshot)
  })
  win.on('moved', () => {
    const b = win.getBounds()
    setAppState('miniWindow', { x: b.x, y: b.y })
  })
  win.on('closed', () => {
    miniWindow = null
    if (!quitting) showMainWindow()
  })
  void win.loadURL(rendererUrl('mini').url)
  getMainWindow()?.hide()
}

export function closeMiniPlayer(): void {
  const win = getMiniWindow()
  if (win) win.close()
  else showMainWindow()
}

export function setMiniAlwaysOnTop(onTop: boolean): void {
  getMiniWindow()?.setAlwaysOnTop(onTop, 'floating')
}
