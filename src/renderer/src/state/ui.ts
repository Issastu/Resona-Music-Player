import { create } from 'zustand'
import type { ReactNode } from 'react'
import type { SortSpec } from '@shared/types'
import type { StartupView } from '@shared/settings'
import { invoke } from '../lib/api'

export type Route =
  | { view: 'songs' }
  | { view: 'albums' }
  | { view: 'album'; key: string }
  | { view: 'artists' }
  | { view: 'artist'; key: string }
  | { view: 'genres' }
  | { view: 'genre'; key: string }
  | { view: 'recent' }
  | { view: 'favorites' }
  | { view: 'history' }
  | { view: 'playlist'; id: number }
  | { view: 'import' }
  | { view: 'stats' }
  | { view: 'settings'; section?: string }
  | { view: 'search'; q: string }
  | { view: 'duplicates' }
  | { view: 'missing' }
  | { view: 'deleted' }
  | { view: 'nowplaying' }

export type RightPanel = 'queue' | 'lyrics' | 'info' | null

export interface Toast {
  id: number
  kind: 'info' | 'success' | 'error'
  message: string
  action?: { label: string; run: () => void }
}

export interface MenuItem {
  label?: string
  icon?: string
  shortcut?: string
  danger?: boolean
  disabled?: boolean
  checked?: boolean
  separator?: boolean
  submenu?: MenuItem[]
  onSelect?: () => void
}

export interface ContextMenuState {
  x: number
  y: number
  items: MenuItem[]
}

export interface DialogState {
  id: number
  render: (close: () => void) => ReactNode
}

interface UiState {
  route: Route
  back: Route[]
  forward: Route[]
  rightPanel: RightPanel
  toasts: Toast[]
  menu: ContextMenuState | null
  dialogs: DialogState[]
  searchQuery: string
  /** Sort order per list view, remembered across restarts. */
  sorts: Record<string, SortSpec>
  setSort: (view: string, sort: SortSpec) => void
  navigate: (route: Route) => void
  goBack: () => void
  goForward: () => void
  setRightPanel: (panel: RightPanel) => void
  toggleRightPanel: (panel: Exclude<RightPanel, null>) => void
  toast: (message: string, kind?: Toast['kind'], action?: Toast['action']) => void
  dismissToast: (id: number) => void
  openMenu: (x: number, y: number, items: MenuItem[]) => void
  closeMenu: () => void
  openDialog: (render: DialogState['render']) => void
  closeDialog: (id: number) => void
  setSearchQuery: (q: string) => void
}

let nextId = 1
const sameRoute = (a: Route, b: Route) => JSON.stringify(a) === JSON.stringify(b)

export const useUi = create<UiState>((set, get) => ({
  route: { view: 'songs' },
  back: [],
  forward: [],
  rightPanel: 'queue',
  toasts: [],
  menu: null,
  dialogs: [],
  searchQuery: '',
  sorts: {},
  setSort: (view, sort) => {
    set((s) => ({ sorts: { ...s.sorts, [view]: sort } }))
    persistUi()
  },
  navigate: (route) => {
    const cur = get().route
    if (sameRoute(cur, route)) return
    set((s) => ({ route, back: [...s.back.slice(-49), cur], forward: [] }))
    persistUi()
  },
  goBack: () => {
    const { back, route } = get()
    if (!back.length) return
    set((s) => ({ route: back[back.length - 1], back: back.slice(0, -1), forward: [route, ...s.forward] }))
  },
  goForward: () => {
    const { forward, route } = get()
    if (!forward.length) return
    set((s) => ({ route: forward[0], forward: forward.slice(1), back: [...s.back, route] }))
  },
  setRightPanel: (rightPanel) => {
    set({ rightPanel })
    persistUi()
  },
  toggleRightPanel: (panel) => {
    set((s) => ({ rightPanel: s.rightPanel === panel ? null : panel }))
    persistUi()
  },
  toast: (message, kind = 'info', action) => {
    const id = nextId++
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, kind, message, action }] }))
    window.setTimeout(() => get().dismissToast(id), kind === 'error' ? 7000 : action ? 6000 : 3500)
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  openMenu: (x, y, items) => set({ menu: { x, y, items } }),
  closeMenu: () => set({ menu: null }),
  openDialog: (render) => set((s) => ({ dialogs: [...s.dialogs, { id: nextId++, render }] })),
  closeDialog: (id) => set((s) => ({ dialogs: s.dialogs.filter((d) => d.id !== id) })),
  setSearchQuery: (searchQuery) => set({ searchQuery })
}))

let persistTimer: number | null = null
function persistUi(): void {
  if (persistTimer !== null) window.clearTimeout(persistTimer)
  persistTimer = window.setTimeout(() => {
    const { route, rightPanel, sorts } = useUi.getState()
    const saved = route.view === 'search' || route.view === 'nowplaying' ? { view: 'songs' } : route
    void invoke('state.saveUi', { route: saved, rightPanel, sorts })
  }, 500)
}

export const toast = (message: string, kind?: Toast['kind'], action?: Toast['action']): void => useUi.getState().toast(message, kind, action)
export const navigate = (route: Route): void => useUi.getState().navigate(route)

export function errorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  // Electron prefixes remote errors with "Error invoking remote method …: Error: "
  return raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

const VIEWS = new Set([
  'songs', 'albums', 'album', 'artists', 'artist', 'genres', 'genre', 'recent', 'favorites', 'history',
  'playlist', 'import', 'stats', 'settings', 'duplicates', 'missing', 'deleted'
])

/** Restore the last route, side panel and sort orders (honouring the "start in" setting). */
export async function restoreUi(startupView: StartupView): Promise<void> {
  const saved = (await invoke('state.getUi').catch(() => ({}))) as { route?: Route; rightPanel?: RightPanel; sorts?: Record<string, SortSpec> }
  const patch: Partial<UiState> = {}
  if (saved.sorts && typeof saved.sorts === 'object') patch.sorts = saved.sorts
  if (saved.rightPanel === null || saved.rightPanel === 'queue' || saved.rightPanel === 'lyrics' || saved.rightPanel === 'info') {
    patch.rightPanel = saved.rightPanel
  }
  if (startupView === 'last') {
    if (saved.route && VIEWS.has(saved.route.view)) patch.route = saved.route
  } else {
    patch.route = { view: startupView === 'statistics' ? 'stats' : startupView } as Route
  }
  useUi.setState(patch)
}
