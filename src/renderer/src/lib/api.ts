import type { IpcEvent, IpcEvents, IpcMethod, IpcMethods } from '@shared/ipc'

export const api = window.resona

export function invoke<K extends IpcMethod>(method: K, ...args: Parameters<IpcMethods[K]>): Promise<Awaited<ReturnType<IpcMethods[K]>>> {
  return window.resona.invoke(method, ...args)
}

export function on<E extends IpcEvent>(event: E, fn: (payload: IpcEvents[E]) => void): () => void {
  return window.resona.on(event, fn)
}
