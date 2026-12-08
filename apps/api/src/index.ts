import { existsSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { createApp } from './app.ts'
import { createDatabase } from './db/index.ts'
import { buildDeps } from './deps.ts'
import { ConfigError, loadEnv } from './env.ts'
import { JOBS } from './jobs/index.ts'
import { Scheduler } from './jobs/scheduler.ts'
import { log, logError } from './log.ts'

/** Boot: config → database (migrations) → API → built web app (production) → jobs. Adapted from Who Got Paid. */
async function main() {
  const cfg = loadEnv()
  const database = createDatabase(cfg.DATABASE_URL, cfg.DATABASE_AUTH_TOKEN)
  await database.migrate()
  const deps = buildDeps(cfg, database)

  const app = new Hono()
  app.route('/', createApp(deps))
  // Unknown API paths stay JSON 404s, also in production where everything else falls back to the SPA.
  app.all('/api/*', (c) => c.json({ error: 'Not found.', code: 'not_found' }, 404))

  // In production one process serves everything: the API above and the built web app below.
  const web = resolve(dirname(fileURLToPath(import.meta.url)), '../../web/dist')
  if (cfg.APP_ENV === 'production' && existsSync(resolve(web, 'index.html'))) {
    const page = readFileSync(resolve(web, 'index.html'), 'utf8')
    app.use('*', serveStatic({ root: relative(process.cwd(), web) }))
    app.get('*', (c) => c.html(page)) // client-side routes such as /t/:mint
    log('serving_web', { from: web })
  }

  const scheduler = new Scheduler(deps, JOBS)
  scheduler.start()
  const sweeper = setInterval(() => void deps.auth.sweep().catch((e) => logError('sweep_failed', e)), 60 * 60_000)

  const server = serve({ fetch: app.fetch, port: cfg.PORT, hostname: cfg.HOST }, (info) => {
    log('listening', {
      url: `http://${cfg.HOST}:${info.port}`,
      plan: cfg.COINGECKO_PLAN,
      coingecko: Boolean(deps.coingecko),
      jupiter: Boolean(deps.jupiter),
      live: cfg.LIVE_TRADING_ENABLED,
      jobs: cfg.JOBS_ENABLED,
    })
  })

  let closing = false
  const shutdown = async (signal: string) => {
    if (closing) return
    closing = true
    log('shutting_down', { signal })
    clearInterval(sweeper)
    await scheduler.stop()
    server.close()
    database.close()
    process.exit(0)
  }
  process.on('SIGINT', () => void shutdown('SIGINT'))
  process.on('SIGTERM', () => void shutdown('SIGTERM'))
}

main().catch((error) => {
  if (error instanceof ConfigError) console.error(error.message)
  else logError('boot_failed', error)
  process.exit(1)
})
