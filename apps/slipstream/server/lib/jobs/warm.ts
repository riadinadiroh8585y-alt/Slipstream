import { CoinGeckoError } from '@slipstream/core'
import { loadMarket } from '../data/market.ts'
import { parseTrendingPools } from '../data/parse.ts'
import { logError } from '../log.ts'
import type { Job } from './types.ts'

/** How many trending tokens to keep warm. Each refresh costs about 5 CoinGecko calls. */
const WARM_COUNT = 3

/**
 * Every 50 s: refreshes the market snapshot of the top trending tokens. Snapshots are served for up
 * to 2 minutes while they refresh (loadMarket), so with this job the first visitor (or a
 * demo) gets the token page and the simulator from cache instead of waiting on CoinGecko.
 * Budget: about 3 × 5 calls per 50 s plus one trending call, roughly 19 of COINGECKO_RPM=100.
 */
export const warmJob: Job = {
  name: 'warmTrending',
  schedule: '*/50 * * * * *',
  ready: true,
  quiet: true,
  description: 'Keeps the top trending tokens cached',
  async run(deps) {
    const cg = deps.coingecko
    if (!cg) return { skipped: 'no key' }
    if (!deps.cfg.WARM_TRENDING) return { skipped: 'WARM_TRENDING=false' }
    const res = await cg.trendingPools()
    // Same order as the home page's trending list (wrapped SOL is skipped there too).
    const mints = [...new Set(parseTrendingPools(res.data).map((p) => p.mint))]
      .filter((m) => m !== 'So11111111111111111111111111111111111111112')
      .slice(0, WARM_COUNT)
    let warmed = 0
    for (const mint of mints) {
      try {
        await loadMarket(cg, mint)
        warmed++
      } catch (err) {
        if (!(err instanceof CoinGeckoError && err.status === 404)) logError('warm_failed', err, { mint })
      }
    }
    return { warmed }
  },
}
