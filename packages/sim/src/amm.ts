import type { PoolKind } from '@slipstream/shared'
import {
  CONCENTRATED_DEXES,
  CURVE_DEXES,
  DEFAULT_FEE_PCT,
  DEPTH_FACTOR_CONCENTRATED,
  FEE_BY_DEX,
  MAX_PRICE_DEVIATION_PCT,
  MIN_POOL_RESERVE_USD,
} from './weights.ts'

/** One pool of the token as CoinGecko reports it, priced in USD. */
export interface PoolInput {
  address: string
  dex: string
  name: string
  /** Total pool reserve in USD (both sides). */
  reserveUsd: number
  /** USD price of *our* token in this pool (base or quote side, whichever our token is). */
  tokenPriceUsd: number
  /** Swap fee in %, when the pool reports one. */
  feePct?: number | null
  createdAt?: string | null
}

/**
 * Constant-product model of one pool: `base` tokens of ours against `quote` USD of the other
 * side. The other side is valued in USD and assumed stable during the replay (seconds to minutes).
 */
export interface ModelPool {
  address: string
  dex: string
  name: string
  kind: PoolKind
  approx: boolean
  feePct: number
  base: number
  quote: number
  reserveUsd: number
  createdAt: string | null
}

export function poolKind(dex: string): PoolKind {
  if (CURVE_DEXES.has(dex)) return 'curve'
  if (CONCENTRATED_DEXES.has(dex)) return 'concentrated'
  return 'cpmm'
}

export const feeFor = (dex: string, reported?: number | null) =>
  reported !== null && reported !== undefined && Number.isFinite(reported) && reported >= 0 ? reported : (FEE_BY_DEX[dex] ?? DEFAULT_FEE_PCT)

/**
 * Pool reserves from CoinGecko's reserve and price: half the reserve sits on each side, so
 * quote = reserve / 2 and base = (reserve / 2) / price. Concentrated pools keep only
 * DEPTH_FACTOR_CONCENTRATED of that as usable depth.
 */
export function toModelPool(p: PoolInput): ModelPool | null {
  if (!(p.reserveUsd > 0) || !(p.tokenPriceUsd > 0)) return null
  const kind = poolKind(p.dex)
  const depth = kind === 'concentrated' ? DEPTH_FACTOR_CONCENTRATED : 1
  const half = (p.reserveUsd / 2) * depth
  return {
    address: p.address,
    dex: p.dex,
    name: p.name,
    kind,
    approx: kind !== 'cpmm',
    feePct: feeFor(p.dex, p.feePct),
    base: half / p.tokenPriceUsd,
    quote: half,
    reserveUsd: p.reserveUsd,
    createdAt: p.createdAt ?? null,
  }
}

/**
 * Model pools usable in the replay: priced, not dust, and priced within MAX_PRICE_DEVIATION_PCT
 * of the deepest pool (a far-off price means a stale or mispriced pool). Arbitrage keeps Solana
 * pools aligned within moments, so small gaps are data timing: every kept pool is re-priced to the
 * deepest pool's price at constant k, giving one clean starting price.
 */
export function modelPools(pools: PoolInput[]): ModelPool[] {
  const usable = pools.filter((p) => p.reserveUsd >= MIN_POOL_RESERVE_USD && p.tokenPriceUsd > 0)
  const ref = [...usable].sort((a, b) => b.reserveUsd - a.reserveUsd)[0]?.tokenPriceUsd
  const kept = usable
    .filter((p) => !ref || Math.abs(p.tokenPriceUsd / ref - 1) * 100 <= MAX_PRICE_DEVIATION_PCT)
    .map(toModelPool)
    .filter((p): p is ModelPool => p !== null)
  return ref ? atPrice(kept, ref) : kept
}

export const clonePools = (pools: ModelPool[]): ModelPool[] => pools.map((p) => ({ ...p }))

export const poolPrice = (p: ModelPool) => p.quote / p.base

/** Depth-weighted market price across pools (USD per token). */
export function marketPrice(pools: ModelPool[]): number {
  const base = pools.reduce((s, p) => s + p.base, 0)
  const quote = pools.reduce((s, p) => s + p.quote, 0)
  return base > 0 ? quote / base : 0
}

const CHUNKS = 40

/** Buys with `usd`, routing each chunk to the cheapest pool. Mutates `pools`; returns tokens received. */
export function buy(pools: ModelPool[], usd: number, chunks = CHUNKS): number {
  if (!(usd > 0) || pools.length === 0) return 0
  const step = usd / chunks
  let tokens = 0
  for (let i = 0; i < chunks; i++) {
    let best = pools[0]!
    for (const p of pools) if (poolPrice(p) < poolPrice(best)) best = p
    const dx = step * (1 - best.feePct / 100)
    const out = (best.base * dx) / (best.quote + dx)
    best.quote += dx
    best.base -= out
    tokens += out
  }
  return tokens
}

/** Sells `tokens`, routing each chunk to the best-paying pool. Mutates `pools`; returns USD received. */
export function sell(pools: ModelPool[], tokens: number, chunks = CHUNKS): number {
  if (!(tokens > 0) || pools.length === 0) return 0
  const step = tokens / chunks
  let usd = 0
  for (let i = 0; i < chunks; i++) {
    let best = pools[0]!
    for (const p of pools) if (poolPrice(p) > poolPrice(best)) best = p
    const dy = step * (1 - best.feePct / 100)
    const out = (best.quote * dy) / (best.base + dy)
    best.base += dy
    best.quote -= out
    usd += out
  }
  return usd
}

/**
 * Moves every pool whose price is above `price` down to it, keeping k (what arbitrage and
 * scattered selling do while the price falls to a level). Mutates `pools`.
 */
export function pushDownTo(pools: ModelPool[], price: number): void {
  for (const p of pools) {
    if (poolPrice(p) <= price) continue
    const k = p.base * p.quote
    p.base = Math.sqrt(k / price)
    p.quote = Math.sqrt(k * price)
  }
}

/** Every pool re-priced to `price` at constant k (where the pools sit when the market trades at `price`). */
export function atPrice(pools: ModelPool[], price: number): ModelPool[] {
  return pools.map((p) => {
    const k = p.base * p.quote
    return { ...p, base: Math.sqrt(k / price), quote: Math.sqrt(k * price) }
  })
}
