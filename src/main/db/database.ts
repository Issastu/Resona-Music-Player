import { DatabaseSync, type StatementSync, type SQLInputValue } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { MIGRATIONS } from './schema'

export type Param = string | number | bigint | boolean | null | undefined | Uint8Array

function bind(params: Param[]): SQLInputValue[] {
  return params.map((p) => {
    if (p === undefined) return null
    if (typeof p === 'boolean') return p ? 1 : 0
    return p as SQLInputValue
  })
}

/**
 * Thin, synchronous wrapper around node:sqlite with a statement cache and nested transactions.
 * All access happens on the main process thread; statements are tiny and indexed, so they never block perceptibly.
 */
export class Database {
  readonly raw: DatabaseSync
  private statements = new Map<string, StatementSync>()
  private txDepth = 0

  constructor(readonly file: string) {
    mkdirSync(dirname(file), { recursive: true })
    this.raw = new DatabaseSync(file, { enableForeignKeyConstraints: true })
    this.raw.exec('PRAGMA journal_mode = WAL')
    this.raw.exec('PRAGMA synchronous = NORMAL')
    this.raw.exec('PRAGMA busy_timeout = 5000')
    this.raw.exec('PRAGMA temp_store = MEMORY')
    this.raw.exec('PRAGMA cache_size = -16000')
    this.migrate()
  }

  private stmt(sql: string): StatementSync {
    let s = this.statements.get(sql)
    if (!s) {
      s = this.raw.prepare(sql)
      this.statements.set(sql, s)
    }
    return s
  }

  all<T>(sql: string, ...params: Param[]): T[] {
    return this.stmt(sql).all(...bind(params)) as T[]
  }

  get<T>(sql: string, ...params: Param[]): T | undefined {
    return this.stmt(sql).get(...bind(params)) as T | undefined
  }

  run(sql: string, ...params: Param[]): { changes: number; lastId: number } {
    const r = this.stmt(sql).run(...bind(params))
    return { changes: Number(r.changes), lastId: Number(r.lastInsertRowid) }
  }

  exec(sql: string): void {
    this.raw.exec(sql)
  }

  /** Runs `fn` atomically. Nested calls use savepoints. */
  tx<T>(fn: () => T): T {
    const depth = this.txDepth
    const sp = `sp_${depth}`
    this.raw.exec(depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`)
    this.txDepth++
    try {
      const result = fn()
      this.txDepth--
      this.raw.exec(depth === 0 ? 'COMMIT' : `RELEASE ${sp}`)
      return result
    } catch (err) {
      this.txDepth--
      try {
        this.raw.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`)
      } catch {
        /* the original error is more useful */
      }
      throw err
    }
  }

  private migrate(): void {
    const row = this.raw.prepare('PRAGMA user_version').get() as { user_version: number }
    let version = row.user_version
    for (const migration of MIGRATIONS) {
      if (migration.version <= version) continue
      this.raw.exec('BEGIN IMMEDIATE')
      try {
        this.raw.exec(migration.sql)
        this.raw.exec(`PRAGMA user_version = ${migration.version}`)
        this.raw.exec('COMMIT')
        version = migration.version
      } catch (err) {
        this.raw.exec('ROLLBACK')
        throw new Error(`Database migration ${migration.version} failed: ${(err as Error).message}`)
      }
    }
  }

  get schemaVersion(): number {
    return (this.raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
  }

  /** Consistent snapshot of the whole database into a new file. */
  backupTo(target: string): void {
    this.raw.exec('PRAGMA wal_checkpoint(FULL)')
    this.raw.prepare('VACUUM INTO ?').run(target)
  }

  close(): void {
    this.statements.clear()
    try {
      this.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    } catch {
      /* ignore */
    }
    this.raw.close()
  }
}

let instance: Database | null = null

export function openDatabase(file: string): Database {
  instance = new Database(file)
  return instance
}

export function db(): Database {
  if (!instance) throw new Error('Database not opened')
  return instance
}
