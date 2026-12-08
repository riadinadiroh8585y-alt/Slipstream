import { createApp, createRouter, toWebHandler, type EventHandler } from 'h3'
import type { Deps } from '../server/lib/deps.ts'
import { setDeps } from '../server/lib/http.ts'
import apiMiddleware from '../server/middleware/api.ts'

/**
 * The real Nitro route files mounted on a plain h3 app, so tests exercise the same handlers and
 * middleware as the server, without building Nuxt. File paths map to routes like Nitro does:
 * `api/v1/tokens/[mint]/index.get.ts` → GET /api/v1/tokens/:mint.
 */
const files = import.meta.glob<{ default: EventHandler }>('../server/api/**/*.ts', { eager: true })

function routeOf(file: string): { path: string; method: 'get' | 'post' | 'use' } {
  let rel = file.replace('../server/', '/').replace(/\.ts$/, '')
  let method: 'get' | 'post' | 'use' = 'use'
  const m = rel.match(/\.(get|post)$/)
  if (m) {
    method = m[1] as 'get' | 'post'
    rel = rel.slice(0, -m[0].length)
  }
  const path = rel
    .replace(/\/index$/, '')
    .replace(/\[\.\.\.[^\]]+\]/g, '**')
    .replace(/\[([^\]]+)\]/g, ':$1')
  return { path, method }
}

export function testServer(deps: Deps): (request: Request) => Promise<Response> {
  setDeps(deps)
  const router = createRouter()
  for (const [file, mod] of Object.entries(files)) {
    const { path, method } = routeOf(file)
    if (method === 'use') router.use(path, mod.default)
    else router[method](path, mod.default)
  }
  const app = createApp()
  app.use(apiMiddleware)
  app.use(router)
  return toWebHandler(app)
}
