import { isSolanaAddress } from '@slipstream/core'
import { badRequest } from '../errors.ts'

const DATE = /^\d{4}-\d{2}-\d{2}$/

export function dateParam(value: string): string {
  if (!DATE.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw badRequest('Date must look like 2026-12-10.', 'bad_date')
  }
  return value
}

export function addressParam(value: string, what = 'address'): string {
  if (!isSolanaAddress(value)) throw badRequest(`That is not a valid Solana ${what}.`, 'bad_address')
  return value
}

/** Integer query parameter clamped to [min, max]. */
export function intQuery(value: string | undefined, fallback: number, min: number, max: number): number {
  const n = value === undefined ? fallback : Number.parseInt(value, 10)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

/** YYYY-MM-DD of a date `days` before `from` (UTC). */
export function daysAgo(days: number, from = new Date()): string {
  return new Date(from.getTime() - days * 86_400_000).toISOString().slice(0, 10)
}

/** Public, cacheable responses (reports change at most once a day). */
export const CACHE_PUBLIC = 'public, max-age=60, s-maxage=600'
