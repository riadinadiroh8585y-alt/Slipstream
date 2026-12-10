import { resolve } from 'node:path'
import { createDatabase } from './db/index.ts'
import { buildDeps, type Deps } from './deps.ts'
import { loadEnv } from './env.ts'
import { setBooting, setDeps } from './http.ts'
import { JOBS } from './jobs/index.ts'
import { Scheduler } from './jobs/scheduler.ts'
import { log, logError } from './log.ts'

/**
 * Boot, run once per server process from the Nitro plugin: config → database (migrations) →
 * dependencies → background jobs. Kept on globalThis so dev hot reloads never start jobs twice.
 */
interface Running {
  deps: Deps
  scheduler: Scheduler
  sweeper: ReturnType<typeof setInterval>
}
const KEY = Symbol.for('slipstream.running')
const store = globalThis as unknown as { [KEY]?: Promise<Running> }

export function boot(): Promise<Running> {
  store[KEY] ??= (async () => {
    const cfg = loadEnv()
    const database = createDatabase(cfg.DATABASE_URL, cfg.DATABASE_AUTH_TOKEN)
    await database.migrate(process.env.MIGRATIONS_DIR ?? resolve(process.cwd(), 'drizzle'))
    const deps = buildDeps(cfg, database)
    setDeps(deps)
    const scheduler = new Scheduler(deps, JOBS)
    scheduler.start()
    const sweeper = setInterval(() => void deps.auth.sweep().catch((e) => logError('sweep_failed', e)), 60 * 60_000)
    log('ready', { plan: cfg.COINGECKO_PLAN, coingecko: Boolean(deps.coingecko), jupiter: Boolean(deps.jupiter), live: cfg.LIVE_TRADING_ENABLED, jobs: cfg.JOBS_ENABLED })
    return { deps, scheduler, sweeper }
  })()
  setBooting(store[KEY])
  // A previous module instance (dev reload) may hold the deps: re-bind them to this instance.
  void store[KEY].then((r) => setDeps(r.deps))
  return store[KEY]
}

export async function shutdown(): Promise<void> {
  const running = await store[KEY]?.catch(() => undefined)
  if (!running) return
  clearInterval(running.sweeper)
  await running.scheduler.stop()
  running.deps.database.close()
  delete store[KEY]
}
