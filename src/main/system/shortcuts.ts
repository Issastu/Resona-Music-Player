import { globalShortcut } from 'electron'
import type { PlayerCommand } from '@shared/types'
import { sendTo } from '../ipc'
import { settings } from '../settings'
import { getMainWindow } from '../windows'

/**
 * System-wide hotkeys. Hardware media keys (play/pause, next, previous) are handled by Chromium's
 * Media Session integration (Windows media flyout) and must NOT be registered here, or they would fire twice.
 */
export const GLOBAL_SHORTCUTS: { accelerator: string; label: string; command: PlayerCommand }[] = [
  { accelerator: 'CommandOrControl+Alt+Space', label: 'Play / pause', command: { type: 'toggle' } },
  { accelerator: 'CommandOrControl+Alt+Right', label: 'Next track', command: { type: 'next' } },
  { accelerator: 'CommandOrControl+Alt+Left', label: 'Previous track', command: { type: 'previous' } },
  { accelerator: 'CommandOrControl+Alt+Up', label: 'Volume up', command: { type: 'volumeBy', delta: 0.05 } },
  { accelerator: 'CommandOrControl+Alt+Down', label: 'Volume down', command: { type: 'volumeBy', delta: -0.05 } }
]

export function applyGlobalShortcuts(): string[] {
  globalShortcut.unregisterAll()
  const failed: string[] = []
  if (!settings().general.globalShortcuts) return failed
  for (const s of GLOBAL_SHORTCUTS) {
    const ok = globalShortcut.register(s.accelerator, () => sendTo(getMainWindow(), 'player.command', s.command))
    if (!ok) failed.push(s.accelerator)
  }
  return failed
}

export function releaseGlobalShortcuts(): void {
  globalShortcut.unregisterAll()
}
