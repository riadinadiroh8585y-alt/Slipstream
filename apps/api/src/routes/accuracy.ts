import { desc, max } from 'drizzle-orm'
import { Hono } from 'hono'
import type { AccuracyReport } from '@eq/shared'
import type { Deps } from '../deps.ts'

const median = (xs: number[]) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2
}

/**
 * Mean absolute error of predicted vs observed price impact, in percentage points of impact.
 * (A relative MAPE explodes on near-zero impacts, so we report absolute error.)
 */
export function summarize(rows: { predictedPct: number; actualPct: number; dex: string; sizeUsd: number }[], updatedAt: string | null): AccuracyReport {
  const err = rows.map((r) => Math.abs(r.predictedPct - r.actualPct))
  const byDex = new Map<string, number[]>()
  for (const [i, r] of rows.entries()) byDex.set(r.dex, [...(byDex.get(r.dex) ?? []), err[i]!])
  return {
    samples: rows.length,
    meanAbsErrPct: rows.length ? err.reduce((s, e) => s + e, 0) / rows.length : null,
    medianAbsErrPct: median(err),
    byDex: [...byDex.entries()].map(([dex, e]) => ({ dex, samples: e.length, meanAbsErrPct: e.reduce((s, x) => s + x, 0) / e.length })).sort((a, b) => b.samples - a.samples),
    points: rows.slice(0, 400).map((r) => ({ predictedPct: r.predictedPct, actualPct: r.actualPct, dex: r.dex, sizeUsd: r.sizeUsd })),
    updatedAt,
  }
}

export function accuracyRoutes(deps: Deps) {
  const app = new Hono()
  const { db, t } = deps.database

  app.get('/accuracy', async (c) => {
    const [rows, [last]] = await Promise.all([
      db.select().from(t.accuracySamples).orderBy(desc(t.accuracySamples.at)).limit(2000),
      db.select({ at: max(t.accuracySamples.at) }).from(t.accuracySamples),
    ])
    return c.json(summarize(rows, last?.at ?? null))
  })

  return app
}
