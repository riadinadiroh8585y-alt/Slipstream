import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { createClient, type Client } from '@libsql/client/web'
import { drizzle, type SqliteRemoteDatabase } from 'drizzle-orm/sqlite-proxy'
import { migrate } from 'drizzle-orm/sqlite-proxy/migrator'
import * as schema from './schema.ts'

/**
 * SQLite through Drizzle's proxy driver, so one schema and one query API run on two backends:
 * - `file:` URLs (development, tests, a single server with a volume) use Node's built-in
 *   `node:sqlite`. No native add-on, so Nitro's dev worker can reload safely.
 * - `libsql://` / `https://` URLs (Turso in production) use the pure-JS libSQL web client.
 * Adapted from Who Got Paid (apps/api/src/db/index.ts).
 */

export type Db = SqliteRemoteDatabase<typeof schema>

export interface Database {
  db: Db
  t: typeof schema
  migrate(folder?: string): Promise<void>
  ping(): Promise<boolean>
  close(): void
}

type Method = 'run' | 'all' | 'values' | 'get'
interface Backend {
  query(sql: string, params: unknown[], method: Method): Promise<{ rows: unknown[] }>
  exec(sql: string): Promise<void>
  close(): void
}

/** Unbundled (tests, scripts): apps/slipstream/drizzle. The bundled server passes its own path (boot.ts). */
const defaultMigrations = () => resolve(dirname(fileURLToPath(import.meta.url)), '../../../drizzle')

function localBackend(url: string): Backend {
  const raw = url.slice('file:'.length)
  const path = raw === ':memory:' || raw === '' ? ':memory:' : resolve(raw)
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const sqlite = new DatabaseSync(path)
  if (path !== ':memory:') {
    sqlite.exec('PRAGMA journal_mode = WAL')
    sqlite.exec('PRAGMA busy_timeout = 5000')
  }
  return {
    async query(sql, params, method) {
      const stmt = sqlite.prepare(sql)
      const args = params as SQLInputValue[]
      if (method === 'run') {
        stmt.run(...args)
        return { rows: [] }
      }
      // Drizzle maps result columns by position, so rows come back as arrays.
      stmt.setReturnArrays(true)
      if (method === 'get') return { rows: (stmt.get(...args) as unknown[] | undefined) ?? (undefined as unknown as unknown[]) }
      return { rows: stmt.all(...args) as unknown[] }
    },
    async exec(sql) {
      sqlite.exec(sql)
    },
    close: () => sqlite.close(),
  }
}

function remoteBackend(url: string, authToken?: string): Backend {
  const client: Client = createClient({ url, authToken: authToken || undefined })
  return {
    async query(sql, params, method) {
      const result = await client.execute({ sql, args: params as never })
      if (method === 'run') return { rows: [] }
      const rows = result.rows.map((row) => Array.from(row as unknown as ArrayLike<unknown>))
      return { rows: method === 'get' ? (rows[0] as unknown[]) : rows }
    },
    async exec(sql) {
      await client.execute(sql)
    },
    close: () => client.close(),
  }
}

export function createDatabase(url: string, authToken?: string): Database {
  const backend = url.startsWith('file:') || url === ':memory:' ? localBackend(url === ':memory:' ? 'file::memory:' : url) : remoteBackend(url, authToken)
  const db = drizzle((sql, params, method) => backend.query(sql, params, method), { schema })
  return {
    db,
    t: schema,
    migrate: async (folder?: string) => {
      await migrate(
        db,
        async (queries) => {
          for (const q of queries) if (q.trim()) await backend.exec(q)
        },
        { migrationsFolder: folder ?? defaultMigrations() },
      )
    },
    ping: async () => {
      try {
        await backend.query('SELECT 1', [], 'values')
        return true
      } catch {
        return false
      }
    },
    close: () => backend.close(),
  }
}
