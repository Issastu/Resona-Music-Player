import { contextBridge, ipcRenderer, webUtils } from 'electron'
import {
  EVENT_CHANNEL,
  INVOKE_CHANNEL,
  SEND_CHANNEL,
  SYNC_SAVE_CHANNEL,
  type InvokeResult,
  type IpcEvent,
  type IpcEvents,
  type IpcMethod,
  type IpcMethods,
  type IpcSends
} from '@shared/ipc'
import type { SavedSession } from '@shared/types'
import type { ResonaApi } from '@shared/api'

type Listener = (payload: unknown) => void
const listeners = new Map<string, Set<Listener>>()

ipcRenderer.on(EVENT_CHANNEL, (_event, name: string, payload: unknown) => {
  const set = listeners.get(name)
  if (!set) return
  for (const fn of set) {
    try {
      fn(payload)
    } catch (err) {
      console.error(`[resona] listener for ${name} failed`, err)
    }
  }
})

const api: ResonaApi = {
  async invoke<K extends IpcMethod>(
    method: K,
    ...args: Parameters<IpcMethods[K]>
  ): Promise<Awaited<ReturnType<IpcMethods[K]>>> {
    const result = (await ipcRenderer.invoke(INVOKE_CHANNEL, method, args)) as InvokeResult<
      Awaited<ReturnType<IpcMethods[K]>>
    >
    if (result.ok) return result.value
    throw new Error(result.error)
  },
  on<E extends IpcEvent>(event: E, fn: (payload: IpcEvents[E]) => void): () => void {
    let set = listeners.get(event)
    if (!set) {
      set = new Set()
      listeners.set(event, set)
    }
    set.add(fn as Listener)
    return () => set!.delete(fn as Listener)
  },
  send<K extends keyof IpcSends>(channel: K, payload: IpcSends[K]): void {
    ipcRenderer.send(SEND_CHANNEL, channel, payload)
  },
  /** Synchronous save used from `beforeunload`, so the last position is never lost on quit. */
  saveSessionSync(session: SavedSession): void {
    ipcRenderer.sendSync(SYNC_SAVE_CHANNEL, session)
  },
  /** Absolute filesystem path of a dropped File (Electron removed File.path). */
  pathForFile(file: File): string {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
  platform: process.platform
}

contextBridge.exposeInMainWorld('resona', api)
