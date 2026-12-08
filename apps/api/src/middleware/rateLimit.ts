import { getConnInfo } from '@hono/node-server/conninfo'
import type { Context, MiddlewareHandler } from 'hono'

/**
 * Per-IP sliding-window rate limiter for public endpoints that cost CoinGecko calls or DB work.
 * Adapted from Who Got Paid, originally larp-checker (middleware/rateLimit.ts).
 */
const WINDOW_MS = 60_000

function clientIp(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const forwarded = c.req.header('x-forwarded-for')?.split(',')[0]?.trim()
    if (forwarded) return forwarded
  }
  try {
    return getConnInfo(c).remote.address ?? 'unknown'
  } catch {
    return 'unknown' // no socket, e.g. app.request() in tests
  }
}

export function rateLimit(opts: { perMinute: number; trustProxy: boolean }): MiddlewareHandler {
  const hits = new Map<string, number[]>()
  return async (c, next) => {
    const now = Date.now()
    const ip = clientIp(c, opts.trustProxy)
    const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS)
    if (recent.length >= opts.perMinute) {
      hits.set(ip, recent)
      c.header('Retry-After', '60')
      return c.json({ error: 'Too many requests. Try again in a minute.', code: 'rate_limited' }, 429)
    }
    recent.push(now)
    hits.set(ip, recent)
    if (hits.size > 5000) {
      for (const [key, times] of hits) if (!times.some((t) => now - t < WINDOW_MS)) hits.delete(key)
    }
    await next()
  }
}
