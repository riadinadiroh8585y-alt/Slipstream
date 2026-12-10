import type { Scenario, TpLevel } from '@slipstream/shared'
import { atPrice, buy, clonePools, marketPrice, sell } from './amm.ts'
import { replay, type Market } from './simulator.ts'
import { GUARD_TIGHTEN_PCT, TRANCHE_MAX_IMPACT_PCT } from './weights.ts'

export interface StopSolution {
  /** Stop distance below the entry price, in %. */
  stopPct: number
  /** Realistic loss at that stop. */
  expectedLossPct: number
  /** False when even the tightest stop can't keep the loss within the limit. */
  achievable: boolean
  note: string
}

const TIGHTEST = 0.5
const WIDEST = 95
const FALLBACK_STOP_PCT = 10

/**
 * Finds the stop distance whose *realistic* fill lands at −maxLossPct (bisection; the realistic
 * loss grows with the stop distance). A naive "−30% stop" often fills far below −30% in thin
 * pools, so the trigger has to sit higher than the loss you are willing to take.
 */
export function solveStop(market: Market, sizeUsd: number, maxLossPct: number, scenario: Scenario = 'insiders'): StopSolution {
  const loss = (stop: number) => replay(market, { sizeUsd, stopPct: stop, scenario }).realisticLossPct
  const tight = loss(TIGHTEST)
  if (tight > maxLossPct) {
    // The sellers ahead dominate: no trigger distance fixes that. Use a normal stop (a hair-trigger
    // would fire on noise) and say plainly what to expect.
    const fallback = Math.min(FALLBACK_STOP_PCT, maxLossPct)
    const expected = loss(fallback)
    return {
      stopPct: fallback,
      expectedLossPct: expected,
      achievable: false,
      note: `No stop can keep this loss under −${maxLossPct}%: the sellers ahead of you move the price more than your limit. A −${fallback}% stop is expected to fill at −${expected.toFixed(1)}%. Reduce the size or skip this token.`,
    }
  }
  if (loss(WIDEST) <= maxLossPct) {
    return { stopPct: maxLossPct, expectedLossPct: loss(maxLossPct), achievable: true, note: 'Liquidity is deep enough that the stop fills close to its trigger.' }
  }
  let lo = TIGHTEST
  let hi = WIDEST
  for (let i = 0; i < 40 && hi - lo > 0.05; i++) {
    const mid = (lo + hi) / 2
    if (loss(mid) <= maxLossPct) lo = mid
    else hi = mid
  }
  const stopPct = Math.round(lo * 10) / 10
  const expected = loss(stopPct)
  return {
    stopPct,
    expectedLossPct: expected,
    achievable: true,
    note:
      stopPct < maxLossPct - 0.5
        ? `Trigger raised from −${maxLossPct}% to −${stopPct}% so the expected fill is about −${expected.toFixed(1)}%.`
        : `Trigger at −${stopPct}%: expected fill about −${expected.toFixed(1)}%.`,
  }
}

export interface TpTranche {
  multiple: number
  triggerPriceUsd: number
  /** % of the position this tranche sells. */
  sellPct: number
  impactPct: number
}

/**
 * Take-profit tranches: at each level, the sell is split until one tranche moves the price at
 * most TRANCHE_MAX_IMPACT_PCT, so taking profit doesn't crash the price you're selling into.
 */
export function takeProfitTranches(market: Market, sizeUsd: number, levels: TpLevel[]): TpTranche[] {
  const pools = clonePools(market.pools)
  const tokens = buy(pools, sizeUsd)
  if (!(tokens > 0)) return []
  const entryAvg = sizeUsd / tokens
  const out: TpTranche[] = []
  for (const level of levels) {
    if (!(level.multiple > 1) || !(level.sellPct > 0)) continue
    const price = entryAvg * level.multiple
    const amount = (tokens * level.sellPct) / 100
    const impactOf = (tokensSold: number) => {
      const at = atPrice(pools, price)
      const before = marketPrice(at)
      sell(at, tokensSold, 10)
      return (1 - marketPrice(at) / before) * 100
    }
    let parts = 1
    while (parts < 20 && impactOf(amount / parts) > TRANCHE_MAX_IMPACT_PCT) parts++
    const impact = impactOf(amount / parts)
    for (let i = 0; i < parts; i++) {
      out.push({ multiple: level.multiple, triggerPriceUsd: price * (1 + 0.01 * i), sellPct: level.sellPct / parts, impactPct: impact })
    }
  }
  return out
}

/** Guard: after a qualifying insider sell, move the stop up (never down) to price × (1 − 10%). */
export function tightenedStop(currentStopPriceUsd: number, priceUsd: number): number {
  return Math.max(currentStopPriceUsd, priceUsd * (1 - GUARD_TIGHTEN_PCT / 100))
}

/** Realistic USD received for selling `tokens` right now into the given market (paper fills). */
export function fillNow(market: Market, tokens: number): { usd: number; avgPriceUsd: number } {
  const pools = clonePools(market.pools)
  const usd = sell(pools, tokens)
  return { usd, avgPriceUsd: tokens > 0 ? usd / tokens : 0 }
}

/** Realistic tokens received for buying with `usd` right now (paper entries). */
export function buyNow(market: Market, usd: number): { tokens: number; avgPriceUsd: number } {
  const pools = clonePools(market.pools)
  const tokens = buy(pools, usd)
  return { tokens, avgPriceUsd: tokens > 0 ? usd / tokens : 0 }
}

/** Predicted price impact (%, negative) of one sell of `tokens` into a pool at `price` (accuracy check). */
export function predictedSellImpactPct(market: Market, priceUsd: number, tokens: number): number {
  const pools = atPrice(market.pools, priceUsd)
  const before = marketPrice(pools)
  sell(pools, tokens, 10)
  return (marketPrice(pools) / before - 1) * 100
}
