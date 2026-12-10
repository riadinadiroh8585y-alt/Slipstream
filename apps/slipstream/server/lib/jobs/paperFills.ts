import { and, eq, inArray } from 'drizzle-orm'
import { num } from '@slipstream/core'
import { loadMarket } from '../data/market.ts'
import { logError } from '../log.ts'
import { closePaper, fillPaperTp } from '../services/plans.ts'
import type { Deps } from '../deps.ts'
import type { Job } from './types.ts'

type PlanRow = typeof import('../db/schema.ts').plans.$inferSelect

/** CoinGecko's batched price endpoint takes up to 30 addresses per call. */
const PRICE_BATCH = 30

/** Live plans: the last trigger alerted per plan, so a held stop alerts once, not every tick. */
const lastLiveAlert = new Map<string, string>()

/**
 * Every 15 s: marks active plans to market with one batched CoinGecko price call, then fires
 * paper stop-losses and take-profits at the *realistic* fill (same simulator as the plan).
 * Live plans get "exit now" alerts instead (their stop is watched, not a resting order).
 */
export const paperFillsJob: Job = {
  name: 'paperFills',
  schedule: '*/15 * * * * *',
  ready: true,
  description: 'Mark-to-market and paper TP/SL fills',
  async run(deps) {
    const cg = deps.coingecko
    if (!cg) return { skipped: 'no key' }
    const { db, t } = deps.database
    const active = await db.select().from(t.plans).where(eq(t.plans.status, 'active'))
    if (!active.length) return { plans: 0 }
    const mints = [...new Set(active.map((p) => p.mint))]
    const prices: Record<string, unknown> = {}
    for (let i = 0; i < mints.length; i += PRICE_BATCH) {
      const batch = mints.slice(i, i + PRICE_BATCH)
      const res = await cg.get(`/onchain/simple/networks/solana/token_price/${batch.join(',')}`, {}, 10_000)
      Object.assign(prices, (res.data as any)?.data?.attributes?.token_prices ?? {})
    }
    let fills = 0
    let failed = 0
    for (const plan of active) {
      const price = num(prices[plan.mint] ?? prices[plan.mint.toLowerCase()])
      if (price === null) continue
      try {
        fills += await markPlan(deps, plan, price)
      } catch (err) {
        failed++
        logError('paper_fill_failed', err, { plan: plan.id })
      }
    }
    for (const id of lastLiveAlert.keys()) if (!active.some((p) => p.id === id)) lastLiveAlert.delete(id)
    return { plans: active.length, fills, failed }
  },
}

/** Marks one plan to market and fires its paper SL/TPs; returns the number of fills. */
async function markPlan(deps: Deps, plan: PlanRow, price: number): Promise<number> {
  const { db, t } = deps.database
  const cg = deps.coingecko!
  let fills = 0
  await db.update(t.plans).set({ lastPriceUsd: price }).where(eq(t.plans.id, plan.id))
  deps.events.publish(plan.id, 'price.tick', { priceUsd: price, at: new Date().toISOString() })

  const orders = await db
    .select()
    .from(t.orders)
    .where(and(eq(t.orders.planId, plan.id), inArray(t.orders.kind, ['sl', 'tp']), eq(t.orders.status, 'planned')))
  const sl = orders.find((o) => o.kind === 'sl')
  const slHit = plan.slPriceUsd !== null && price <= plan.slPriceUsd
  const tpsHit = orders.filter((o) => o.kind === 'tp' && o.triggerPriceUsd !== null && price >= o.triggerPriceUsd)
  if (!slHit && !tpsHit.length) {
    lastLiveAlert.delete(plan.id)
    return 0
  }

  if (plan.mode === 'live') {
    const kind = slHit ? 'stop' : `take_profit:${tpsHit.map((o) => o.id).join(',')}`
    if (lastLiveAlert.get(plan.id) === kind) return 0
    lastLiveAlert.set(plan.id, kind)
    const what = slHit ? `Stop hit at $${price.toPrecision(4)}` : `Take-profit reached at $${price.toPrecision(4)}`
    deps.events.publish(plan.id, 'guard.alert', { kind: slHit ? 'stop' : 'take_profit', priceUsd: price, action: `${what}: tap "Exit now" to sign the sell.` })
    return 0
  }
  const m = await loadMarket(cg, plan.mint)
  if (slHit && sl) {
    await closePaper(deps, { ...plan, lastPriceUsd: price }, m, 'sl', `Stop hit at $${price.toPrecision(4)}; filled at the realistic price`)
    return 1
  }
  let row = { ...plan, lastPriceUsd: price }
  for (const tp of tpsHit) {
    await fillPaperTp(deps, row, tp, m)
    fills++
    const [fresh] = await db.select().from(t.plans).where(eq(t.plans.id, plan.id)).limit(1)
    if (!fresh || fresh.status !== 'active') break
    row = { ...fresh, lastPriceUsd: price }
  }
  return fills
}
