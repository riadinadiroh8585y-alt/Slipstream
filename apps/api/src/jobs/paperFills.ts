import { and, eq, inArray } from 'drizzle-orm'
import { num } from '@eq/core'
import { loadMarket } from '../data/market.ts'
import { closePaper, fillPaperTp } from '../services/plans.ts'
import type { Job } from './types.ts'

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
    const mints = [...new Set(active.map((p) => p.mint))].slice(0, 30)
    const res = await cg.get(`/onchain/simple/networks/solana/token_price/${mints.join(',')}`, {}, 10_000)
    const prices = ((res.data as any)?.data?.attributes?.token_prices ?? {}) as Record<string, unknown>
    let fills = 0
    for (const plan of active) {
      const price = num(prices[plan.mint] ?? prices[plan.mint.toLowerCase()])
      if (price === null) continue
      await db.update(t.plans).set({ lastPriceUsd: price }).where(eq(t.plans.id, plan.id))
      deps.events.publish(plan.id, 'price.tick', { priceUsd: price, at: new Date().toISOString() })

      const orders = await db
        .select()
        .from(t.orders)
        .where(and(eq(t.orders.planId, plan.id), inArray(t.orders.kind, ['sl', 'tp']), eq(t.orders.status, 'planned')))
      const sl = orders.find((o) => o.kind === 'sl')
      const slHit = plan.slPriceUsd !== null && price <= plan.slPriceUsd
      const tpsHit = orders.filter((o) => o.kind === 'tp' && o.triggerPriceUsd !== null && price >= o.triggerPriceUsd)
      if (!slHit && !tpsHit.length) continue

      if (plan.mode === 'live') {
        const what = slHit ? `Stop hit at $${price.toPrecision(4)}` : `Take-profit reached at $${price.toPrecision(4)}`
        deps.events.publish(plan.id, 'guard.alert', { kind: slHit ? 'stop' : 'take_profit', priceUsd: price, action: `${what}: tap "Exit now" to sign the sell.` })
        continue
      }
      const m = await loadMarket(cg, plan.mint)
      if (slHit && sl) {
        await closePaper(deps, { ...plan, lastPriceUsd: price }, m, 'sl', `Stop hit at $${price.toPrecision(4)}; filled at the realistic price`)
        fills++
        continue
      }
      let row = { ...plan, lastPriceUsd: price }
      for (const tp of tpsHit) {
        await fillPaperTp(deps, row, tp, m)
        fills++
        const [fresh] = await db.select().from(t.plans).where(eq(t.plans.id, plan.id)).limit(1)
        if (!fresh || fresh.status !== 'active') break
        row = { ...fresh, lastPriceUsd: price }
      }
    }
    return { plans: active.length, fills }
  },
}
