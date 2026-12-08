import { Hono } from 'hono'
import { cors } from 'hono/cors'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { ApiError } from '@eq/shared'
import type { AppEnv } from './auth/session.ts'
import type { Deps } from './deps.ts'
import { AppError } from './errors.ts'
import { logError } from './log.ts'
import { accuracyRoutes } from './routes/accuracy.ts'
import { authRoutes } from './routes/auth.ts'
import { metaRoutes } from './routes/meta.ts'
import { planRoutes } from './routes/plans.ts'
import { tokenRoutes } from './routes/tokens.ts'

/**
 * The HTTP surface, all under /api/v1. Reads are public; anything that changes state needs a
 * session, an allowed origin and the session's CSRF token (Auth.protect).
 * Structure adapted from Who Got Paid (apps/api/src/app.ts).
 */
export function createApp(deps: Deps) {
  const app = new Hono<AppEnv>().basePath('/api/v1')

  app.use(async (c, next) => {
    await next()
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Referrer-Policy', 'no-referrer')
    if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store')
  })
  app.use(
    cors({
      origin: (origin) => (deps.cfg.allowedOrigins.includes(origin) ? origin : null),
      allowMethods: ['GET', 'POST'],
      allowHeaders: ['content-type', 'x-csrf-token'],
      credentials: true,
    }),
  )
  app.use(deps.auth.load())
  app.use(deps.auth.protect())

  app.route('/', metaRoutes(deps))
  app.route('/', authRoutes(deps))
  app.route('/', tokenRoutes(deps))
  app.route('/', planRoutes(deps))
  app.route('/', accuracyRoutes(deps))

  app.notFound((c) => c.json({ error: 'Not found.', code: 'not_found' } satisfies ApiError, 404))

  app.onError((error, c) => {
    if (error instanceof AppError) {
      return c.json({ error: error.message, code: error.code } satisfies ApiError, error.status as ContentfulStatusCode)
    }
    if (error && typeof error === 'object' && 'name' in error && (error.name === 'CoinGeckoError' || error.name === 'JupiterError')) {
      logError('upstream_failed', error, { path: c.req.path })
      return c.json({ error: 'A data source did not answer. Try again in a moment.', code: 'upstream' } satisfies ApiError, 502)
    }
    // Details stay in the log; the client gets a stable, harmless message.
    logError('request_failed', error, { method: c.req.method, path: c.req.path })
    return c.json({ error: 'Something went wrong.', code: 'internal' } satisfies ApiError, 500)
  })

  return app
}
