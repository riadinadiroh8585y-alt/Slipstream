import type { LossPoint, Scenario } from '@slipstream/shared'
import { buy, clonePools, marketPrice, pushDownTo, sell, type ModelPool } from './amm.ts'
import { firstWave, type HolderInput, type QueueContext } from './queue.ts'
import { SCORE_SIZE_USD, SCORE_STOP_PCT } from './weights.ts'

export interface Market {
  pools: ModelPool[]
  holders: HolderInput[]
  ctx: QueueContext
}

export interface Trade {
  sizeUsd: number
  stopPct: number
  scenario: Scenario
}

export interface Replay {
  spotPriceUsd: number
  entryAvgPriceUsd: number
  entryImpactPct: number
  tokens: number
  triggerPriceUsd: number
  naiveLossPct: number
  realisticExitPriceUsd: number
  realisticLossPct: number
  slippagePct: number
  sellersAhead: number
  usdAhead: number
}

/**
 * Replays one trade:
 * 1. Your entry buy moves the pools.
 * 2. The holders ahead of you (q ≥ 0.5) sell their first wave, most likely seller first.
 * 3. If the price is still above your stop, scattered selling takes it down to the stop.
 * 4. Your stop sells everything into what is left.
 * Naive = the fill you'd expect if the stop filled exactly at its trigger.
 */
export function replay(market: Market, trade: Trade): Replay {
  const pools = clonePools(market.pools)
  const spot = marketPrice(pools)
  const tokens = buy(pools, trade.sizeUsd)
  if (!(tokens > 0) || !(spot > 0)) throw new Error('No usable liquidity to simulate against.')
  const entryAvg = trade.sizeUsd / tokens
  const trigger = entryAvg * (1 - trade.stopPct / 100)

  let usdAhead = 0
  const wave = firstWave(market.holders, market.ctx, trade.scenario)
  for (const seller of wave) usdAhead += sell(pools, seller.tokens)

  pushDownTo(pools, trigger)
  const usdOut = sell(pools, tokens)
  const fill = usdOut / tokens
  return {
    spotPriceUsd: spot,
    entryAvgPriceUsd: entryAvg,
    entryImpactPct: (entryAvg / spot - 1) * 100,
    tokens,
    triggerPriceUsd: trigger,
    naiveLossPct: trade.stopPct,
    realisticExitPriceUsd: fill,
    realisticLossPct: Math.min(100, Math.max(0, (1 - usdOut / trade.sizeUsd) * 100)),
    slippagePct: Math.max(0, (1 - fill / trigger) * 100),
    sellersAhead: wave.length,
    usdAhead,
  }
}

const MIN_SIZE = 10
const MAX_SIZE = 50_000

/**
 * Largest size (USD) whose realistic loss in `scenario` stays within `maxLossPct`, by binary search.
 * Null when even the smallest size breaks the limit (the sellers ahead alone push you past it).
 */
export function maxSafeSize(market: Market, stopPct: number, maxLossPct: number, scenario: Scenario = 'insiders'): number | null {
  const loss = (size: number) => replay(market, { sizeUsd: size, stopPct, scenario }).realisticLossPct
  if (loss(MIN_SIZE) > maxLossPct) return null
  if (loss(MAX_SIZE) <= maxLossPct) return MAX_SIZE
  let lo = MIN_SIZE
  let hi = MAX_SIZE
  for (let i = 0; i < 24 && hi - lo > 1; i++) {
    const mid = Math.sqrt(lo * hi) // sizes span orders of magnitude: search in log space
    if (loss(mid) <= maxLossPct) lo = mid
    else hi = mid
  }
  return Math.floor(lo)
}

export const CURVE_SIZES = [25, 50, 100, 250, 500, 1_000, 2_500, 5_000, 10_000, 25_000]

/** Naive vs realistic loss across sizes (the size-vs-loss curve). */
export function lossCurve(market: Market, stopPct: number, scenario: Scenario, sizes = CURVE_SIZES): LossPoint[] {
  return sizes.map((sizeUsd) => {
    const r = replay(market, { sizeUsd, stopPct, scenario })
    return { sizeUsd, naiveLossPct: r.naiveLossPct, realisticLossPct: r.realisticLossPct }
  })
}

/**
 * Exit Score, 0–100, higher is safer:
 * 100 × (1 − realistic loss of a $100 entry with a 20% stop when insiders exit)
 *     × liquidity factor (min(1, log10(reserve USD) / 6)) × √(1 − developer holding %).
 */
export function exitScore(market: Market, totalReserveUsd: number, devHoldingPct: number | null): number {
  if (market.pools.length === 0 || !(totalReserveUsd > 0)) return 0
  const r = replay(market, { sizeUsd: SCORE_SIZE_USD, stopPct: SCORE_STOP_PCT, scenario: 'insiders' })
  const liquidityFactor = Math.min(1, Math.max(0, Math.log10(totalReserveUsd) / 6))
  const dev = Math.min(100, Math.max(0, devHoldingPct ?? 0))
  const score = 100 * (1 - r.realisticLossPct / 100) * liquidityFactor * Math.sqrt(1 - dev / 100)
  return Math.round(Math.min(100, Math.max(0, score)))
}

export const EXIT_SCORE_FORMULA =
  'ExitScore = 100 × (1 − realistic loss of a $100 entry with a 20% stop, insiders scenario) × min(1, log10(total reserve USD) / 6) × √(1 − developer holding % / 100)'
