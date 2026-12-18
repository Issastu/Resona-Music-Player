import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  EVENT_CHANNEL,
  INVOKE_CHANNEL,
  SEND_CHANNEL,
  type InvokeResult,
  type IpcEvent,
  type IpcEvents,
  type IpcMethod,
  type IpcMethods,
  type IpcSends
} from '@shared/ipc'

type AnyHandler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
const handlers = new Map<string, AnyHandler>()
const sendHandlers = new Map<string, (payload: unknown, sender: Electron.WebContents) => void>()

/** Register the implementation of an IPC method. The sender event is passed as the last argument. */
export function handle<K extends IpcMethod>(
  method: K,
  fn: (...args: Parameters<IpcMethods[K]>) => ReturnType<IpcMethods[K]> | Promise<ReturnType<IpcMethods[K]>>
): void {
  if (handlers.has(method)) throw new Error(`IPC method registered twice: ${method}`)
  // The event is deliberately not passed: a trailing extra argument would land in optional parameters.
  handlers.set(method, (_event, ...args) => (fn as (...a: unknown[]) => unknown)(...args))
}

/** Like `handle`, for the few methods that need the calling window (dialogs, title bar). The event comes first. */
export function handleWithEvent<K extends IpcMethod>(
  method: K,
  fn: (event: IpcMainInvokeEvent, ...args: Parameters<IpcMethods[K]>) => ReturnType<IpcMethods[K]> | Promise<ReturnType<IpcMethods[K]>>
): void {
  if (handlers.has(method)) throw new Error(`IPC method registered twice: ${method}`)
  handlers.set(method, (event, ...args) => (fn as (...a: unknown[]) => unknown)(event, ...args))
}

export function onSend<K extends keyof IpcSends>(
  channel: K,
  fn: (payload: IpcSends[K], sender: Electron.WebContents) => void
): void {
  sendHandlers.set(channel, fn as (payload: unknown, sender: Electron.WebContents) => void)
}

export function installIpc(): void {
  ipcMain.handle(INVOKE_CHANNEL, async (event, method: string, args: unknown[]): Promise<InvokeResult<unknown>> => {
    const fn = handlers.get(method)
    if (!fn) return { ok: false, error: `Unknown method: ${method}` }
    try {
      const value = await fn(event, ...(Array.isArray(args) ? args : []))
      return { ok: true, value: value === undefined ? null : value }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.error(`[ipc] ${method} failed:`, err)
      return { ok: false, error: message }
    }
  })
  ipcMain.on(SEND_CHANNEL, (event, channel: string, payload: unknown) => {
    const fn = sendHandlers.get(channel)
    if (fn) {
      try {
        fn(payload, event.sender)
      } catch (err) {
        console.error(`[ipc] send ${channel} failed:`, err)
      }
    }
  })
}

/** Push an event to every open window. */
export function broadcast<E extends IpcEvent>(event: E, payload: IpcEvents[E]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send(EVENT_CHANNEL, event, payload)
    }
  }
}

/** Push an event to one window. */
export function sendTo<E extends IpcEvent>(win: BrowserWindow | null, event: E, payload: IpcEvents[E]): void {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
    win.webContents.send(EVENT_CHANNEL, event, payload)
  }
}
