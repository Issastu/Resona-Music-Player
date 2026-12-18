import { create } from 'zustand'
import type { DeepPartial, Settings } from '@shared/settings'
import { invoke, on } from '../lib/api'

interface SettingsState {
  settings: Settings | null
  load: () => Promise<Settings>
  update: (patch: DeepPartial<Settings>) => Promise<Settings>
}

export const useSettingsStore = create<SettingsState>((set) => ({
  settings: null,
  load: async () => {
    const s = await invoke('settings.get')
    set({ settings: s })
    return s
  },
  update: async (patch) => {
    const s = await invoke('settings.update', patch)
    set({ settings: s })
    return s
  }
}))

on('settings.changed', (s) => useSettingsStore.setState({ settings: s }))

/** Non-null settings for components rendered after bootstrap. */
export function useSettings(): Settings {
  const s = useSettingsStore((st) => st.settings)
  if (!s) throw new Error('Settings not loaded')
  return s
}

export function getSettings(): Settings {
  const s = useSettingsStore.getState().settings
  if (!s) throw new Error('Settings not loaded')
  return s
}

export const updateSettings = (patch: DeepPartial<Settings>): Promise<Settings> => useSettingsStore.getState().update(patch)
