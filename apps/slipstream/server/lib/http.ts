import { defineEventHandler, getRequestIP, readBody, setResponseHeader, setResponseStatus, type EventHandlerRequest, type H3Event } from 'h3'
import type { z } from 'zod'
import type { ApiError } from '@slipstream/shared'
import type { Deps } from './deps.ts'
import { AppError, badRequest, tooMany } from './errors.ts'
import { logError } from './log.ts'

/**
 * The glue between Nitro (h3) and Slipstream's framework-free services: dependency access, JSON
 * errors with stable codes, body validation and a per-IP rate limit. Every /api/v1 route goes
 * through `api()`, so they all answer the same way.
 */

// ---------- dependencies (built once by the deps plugin; tests set their own) ----------

let current: Deps | null = null
let booting: Promise<unknown> | null = null
/** Requests that arrive while the server boots wait for it instead of failing. */
export function setBooting(promise: Promise<unknown>): void {
  booting = promise
}
export const whenReady = (): Promise<unknown> => (booting ?? Promise.resolve()).catch(() => undefined)
export function setDeps(deps: Deps | null): void {
  current = deps
}
export function useDeps(): Deps {
  if (!current) throw new AppError(503, 'starting', 'The server is still starting. Try again in a moment.')
  return current
}

// ---------- errors ----------

/** Maps any thrown value to the API's `{ error, code }` body and a status code. */
export function toApiError(event: H3Event, error: unknown): ApiError {
  if (error instanceof AppError) {
    setResponseStatus(event, error.status)
    if (error.status === 429) setResponseHeader(event, 'Retry-After', 60)
    return { error: error.message, code: error.code }
  }
  if (error && typeof error === 'object' && 'name' in error && (error.name === 'CoinGeckoError' || error.name === 'JupiterError')) {
    logError('upstream_failed', error, { path: event.path })
    setResponseStatus(event, 502)
    return { error: 'A data source did not answer. Try again in a moment.', code: 'upstream' }
  }
  // Details stay in the log; the client gets a stable, harmless message.
  logError('request_failed', error, { method: event.method, path: event.path })
  setResponseStatus(event, 500)
  return { error: 'Something went wrong.', code: 'internal' }
}

export interface ApiOptions {
  /** Count the request against SIM_PER_MINUTE (routes that cost CoinGecko calls). */
  limited?: boolean
  /** Response status on success (default 200). */
  status?: number
  cache?: string
}

/** Defines an /api/v1 route: deps injected, errors mapped, security headers set. */
export function api<T>(fn: (event: H3Event, deps: Deps) => T | Promise<T>, opts: ApiOptions = {}) {
  return defineEventHandler<EventHandlerRequest, Promise<T | ApiError>>(async (event) => {
    setResponseHeader(event, 'X-Content-Type-Options', 'nosniff')
    setResponseHeader(event, 'Referrer-Policy', 'no-referrer')
    setResponseHeader(event, 'Cache-Control', opts.cache ?? 'no-store')
    try {
      const deps = useDeps()
      if (opts.limited) rateLimit(event, deps.cfg.SIM_PER_MINUTE, deps.cfg.TRUST_PROXY)
      const result = await fn(event, deps)
      if (opts.status) setResponseStatus(event, opts.status)
      return result
    } catch (error) {
      return toApiError(event, error)
    }
  })
}

// ---------- input ----------

export async function parseBody<T>(event: H3Event, schema: z.ZodType<T>): Promise<T> {
  const raw: unknown = await readBody(event).catch(() => null)
  const parsed = schema.safeParse(raw)
  if (!parsed.success) throw badRequest('The request body is not valid.', 'bad_body')
  return parsed.data
}

export function param(event: H3Event, name: string): string {
  const value = event.context.params?.[name]
  if (!value) throw badRequest(`Missing ${name}.`)
  return decodeURIComponent(value)
}

// ---------- rate limit ----------

/**
 * Per-IP sliding-window limiter for routes that cost CoinGecko calls or DB work.
 * Adapted from Who Got Paid, originally larp-checker (middleware/rateLimit.ts).
 */
const WINDOW_MS = 60_000
const hits = new Map<string, number[]>()

export function rateLimit(event: H3Event, perMinute: number, trustProxy: boolean): void {
  const now = Date.now()
  const ip = getRequestIP(event, { xForwardedFor: trustProxy }) ?? 'unknown'
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS)
  if (recent.length >= perMinute) {
    hits.set(ip, recent)
    throw tooMany()
  }
  recent.push(now)
  hits.set(ip, recent)
  if (hits.size > 5000) {
    for (const [key, times] of hits) if (!times.some((t) => now - t < WINDOW_MS)) hits.delete(key)
  }
}
