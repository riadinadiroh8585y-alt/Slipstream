import { randomBytes } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { tightenedStop } from '@slipstream/sim'
import { loadMarket } from '../data/market.ts'
import { logError } from '../log.ts'
import { setStop } from '../services/plans.ts'
import type { CoinGeckoClient } from '@slipstream/core'
import type { Deps } from '../deps.ts'
import type { Job } from './types.ts'

/** A seller this deep in profit (or the developer) selling at least GUARD_MIN_SELL_USD triggers the guard. */
const PROFIT_THRESHOLD_PCT = 100
const MAX_MINTS = 10

/**
 * Every 30 s, for active plans: reads the pools' recent large trades and matches sellers with the
 * token's top holders. When a profitable insider starts selling, it records a guard event;
 * paper plans tighten their stop automatically, live plans get an "exit now" alert to sign.
 */
export const guardJob: Job = {
  name: 'guard',
  schedule: '*/30 * * * * *',
  ready: true,
  description: 'Insider-sell guard for active plans',
  async run(deps) {
    const cg = deps.coingecko
    if (!cg) return { skipped: 'no key' }
    const { db, t } = deps.database
    const active = await db.select().from(t.plans).where(eq(t.plans.status, 'active'))
    if (!active.length) return { plans: 0 }
    let alerts = 0
    let failed = 0
    // Upstream budget: at most MAX_MINTS tokens per tick (each costs a market refresh).
    for (const mint of [...new Set(active.map((p) => p.mint))].slice(0, MAX_MINTS)) {
      const plans = active.filter((p) => p.mint === mint)
      try {
        alerts += await guardMint(deps, cg, mint, plans)
      } catch (err) {
        failed++
        logError('guard_mint_failed', err, { mint })
      }
    }
    return { plans: active.length, alerts, failed }
  },
}

type PlanRow = typeof import('../db/schema.ts').plans.$inferSelect

/** One token: matches the last large sells in its top pools against profitable insiders. */
async function guardMint(deps: Deps, cg: CoinGeckoClient, mint: string, plans: PlanRow[]): Promise<number> {
  const { db, t } = deps.database
  let alerts = 0
  // The shared market snapshot already holds the latest trades of the two deepest pools.
  const m = await loadMarket(cg, mint)
  const insiders = new Map(
    m.holders
      .filter((h) => !h.aggregate && (h.address === m.info?.developer || (h.unrealizedPnlPct ?? 0) >= PROFIT_THRESHOLD_PCT))
      .map((h) => [h.address, h]),
  )
  if (!insiders.size) return 0
  for (const trade of m.trades) {
    const seller = insiders.get(trade.wallet)
    if (trade.kind !== 'sell' || !seller || (trade.volumeUsd ?? 0) < deps.cfg.GUARD_MIN_SELL_USD) continue
    for (const plan of plans) {
      if (!plan.activatedAt || trade.at < plan.activatedAt) continue
      const label = seller.address === m.info?.developer ? 'developer' : (seller.label ?? 'top holder')
      const price = trade.priceUsd ?? plan.lastPriceUsd ?? 0
      let action: string
      if (plan.mode === 'paper' && plan.slPriceUsd !== null && price > 0) {
        const next = tightenedStop(plan.slPriceUsd, price)
        action = next > plan.slPriceUsd ? `Stop tightened to $${next.toPrecision(4)}` : 'Stop already tight; no change'
        if (next > plan.slPriceUsd) {
          await setStop(deps, plan.id, next)
          plan.slPriceUsd = next
        }
      } else {
        action = 'Insider selling: consider "Exit now" (sign the sell in your wallet)'
      }
      const inserted = await db
        .insert(t.guardEvents)
        .values({
          id: `ge_${randomBytes(9).toString('base64url')}`,
          planId: plan.id,
          at: trade.at,
          wallet: trade.wallet,
          label,
          soldUsd: trade.volumeUsd ?? 0,
          pnlPct: seller.unrealizedPnlPct,
          action,
          tradeTx: trade.tx,
        })
        .onConflictDoNothing()
        .returning({ id: t.guardEvents.id })
      if (!inserted.length) continue
      alerts++
      deps.events.publish(plan.id, 'guard.alert', { wallet: trade.wallet, label, soldUsd: trade.volumeUsd, unrealizedPnlPct: seller.unrealizedPnlPct, action, tx: trade.tx })
    }
  }
  return alerts
}
