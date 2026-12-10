import { predictedSellImpactPct, toModelPool } from '@slipstream/sim'
import { parseTrades, parseTrendingPools } from '../data/parse.ts'
import type { Job } from './types.ts'

/** Sells at least this big (USD) are worth checking; smaller ones are lost in noise. */
const MIN_SELL_USD = 300
/** The neighbouring trades must be this close in time for their prices to bracket the sell. */
const MAX_GAP_MS = 90_000
const POOLS_PER_RUN = 6
const SAMPLES_PER_POOL = 15

/**
 * Hourly: checks the pool model against reality. For large sells on trending pools, the price
 * just before (previous trade) and just after (next trade) give the observed impact; the model
 * predicts the impact of the same token amount on the same pool. Only observed trades are stored.
 */
export const accuracyJob: Job = {
  name: 'accuracy',
  schedule: '7 * * * *',
  ready: true,
  description: 'Predicted vs observed price impact of real sells',
  async run(deps) {
    const cg = deps.coingecko
    if (!cg) return { skipped: 'no key' }
    const { db, t } = deps.database
    const trending = parseTrendingPools((await cg.trendingPools()).data)
    let samples = 0
    for (const p of trending.filter((x) => (x.reserveUsd ?? 0) > 5_000).slice(0, POOLS_PER_RUN)) {
      const res = await cg.poolTrades(p.pool, undefined, 0)
      if (!res || !p.reserveUsd || !p.priceUsd) continue
      const trades = parseTrades(res.data, p.mint)
      const model = toModelPool({ address: p.pool, dex: p.dex, name: p.symbol, reserveUsd: p.reserveUsd, tokenPriceUsd: p.priceUsd })
      if (!model) continue
      let taken = 0
      for (let i = 1; i < trades.length - 1 && taken < SAMPLES_PER_POOL; i++) {
        const [prev, cur, next] = [trades[i - 1]!, trades[i]!, trades[i + 1]!]
        if (cur.kind !== 'sell' || (cur.volumeUsd ?? 0) < MIN_SELL_USD || !cur.tokenAmount) continue
        if (!prev.priceUsd || !next.priceUsd) continue
        if (Date.parse(cur.at) - Date.parse(prev.at) > MAX_GAP_MS || Date.parse(next.at) - Date.parse(cur.at) > MAX_GAP_MS) continue
        const actual = (next.priceUsd / prev.priceUsd - 1) * 100
        const predicted = predictedSellImpactPct({ pools: [model], holders: [], ctx: { developer: null, poolAddresses: new Set(), soldLastHourUsd: new Map() } }, prev.priceUsd, cur.tokenAmount)
        if (!Number.isFinite(actual) || !Number.isFinite(predicted) || Math.abs(actual) > 80) continue
        const inserted = await db
          .insert(t.accuracySamples)
          .values({ tradeTx: cur.tx, pool: p.pool, mint: p.mint, dex: p.dex, at: cur.at, sizeUsd: cur.volumeUsd ?? 0, predictedPct: predicted, actualPct: actual })
          .onConflictDoNothing()
          .returning({ tx: t.accuracySamples.tradeTx })
        if (inserted.length) {
          samples++
          taken++
        }
      }
    }
    return { samples }
  },
}
