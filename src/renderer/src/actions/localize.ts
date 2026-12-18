/**
 * The built-in smart playlists are stored rows, created with English names. When the UI language changes,
 * rename the ones that still carry a built-in name (in any language) so they follow it.
 * A name or description the user has changed is never touched.
 */
import { SMART_TEMPLATES } from '@shared/smart'
import { allTranslations, t } from '../i18n'
import { invoke } from '../lib/api'
import { usePlaylists } from '../state/playlists'

const FOLDER_NAME = 'Smart playlists'

export async function localizeBuiltIns(): Promise<void> {
  const { playlists, folders } = usePlaylists.getState().snapshot
  const jobs: Promise<unknown>[] = []
  for (const tpl of SMART_TEMPLATES) {
    const names = allTranslations(tpl.name)
    const descriptions = allTranslations(tpl.description)
    for (const p of playlists) {
      if (p.kind !== 'smart' || !names.includes(p.name)) continue
      const patch: { name?: string; description?: string } = {}
      if (p.name !== t(tpl.name)) patch.name = t(tpl.name)
      if (p.description && descriptions.includes(p.description) && p.description !== t(tpl.description)) patch.description = t(tpl.description)
      if (patch.name || patch.description) jobs.push(invoke('playlists.update', p.id, patch))
    }
  }
  const folderNames = allTranslations(FOLDER_NAME)
  for (const f of folders) {
    if (folderNames.includes(f.name) && f.name !== t(FOLDER_NAME)) jobs.push(invoke('playlists.renameFolder', f.id, t(FOLDER_NAME)))
  }
  if (jobs.length) await Promise.allSettled(jobs)
}
