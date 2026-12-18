import { app } from 'electron'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'

let cached: ReturnType<typeof compute> | null = null

function compute() {
  const userData = app.getPath('userData')
  const p = {
    userData,
    database: join(userData, 'resona.db'),
    artwork: join(userData, 'artwork'),
    temp: join(userData, 'temp'),
    bin: join(userData, 'bin'),
    backups: join(userData, 'backups'),
    defaultMusicFolder: join(app.getPath('music'), 'Resona')
  }
  for (const dir of [p.artwork, p.temp, p.bin]) mkdirSync(dir, { recursive: true })
  return p
}

export function paths(): ReturnType<typeof compute> {
  if (!cached) cached = compute()
  return cached
}
