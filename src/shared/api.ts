import type { IpcEvent, IpcEvents, IpcMethod, IpcMethods, IpcSends } from './ipc'
import type { SavedSession } from './types'

/** The API the preload script exposes to renderer windows as `window.resona`. */
export interface ResonaApi {
  invoke<K extends IpcMethod>(method: K, ...args: Parameters<IpcMethods[K]>): Promise<Awaited<ReturnType<IpcMethods[K]>>>
  on<E extends IpcEvent>(event: E, fn: (payload: IpcEvents[E]) => void): () => void
  send<K extends keyof IpcSends>(channel: K, payload: IpcSends[K]): void
  saveSessionSync(session: SavedSession): void
  pathForFile(file: File): string
  platform: string
}
