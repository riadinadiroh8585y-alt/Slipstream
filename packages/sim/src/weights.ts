import type { Scenario } from '@slipstream/shared'

/**
 * Every tunable number of the model, in one versioned place. The Methodology page shows this file's
 * values, so a judge can see exactly what the simulator assumes.
 */
export const WEIGHTS_VERSION = 'v1-2026-12-08'

/** Logistic sell-probability model: q = sigmoid(z − OFFSET). See queue.ts. */
export const Q_WEIGHTS = {
  /** × log1p(max(unrealized PnL %, 0) / 100): the deeper in profit, the likelier to take it. */
  pnl: 0.9,
  /** Wallet is the token's developer (from /info developer_address). */
  developer: 1.2,
  /** Labelled early buyer / sniper / insider. */
  early: 0.8,
  /** Sold in the last hour (pool trades, matched by wallet). */
  soldRecently: 1.0,
  /** Already sold more often than bought: a known seller. */
  netSeller: 0.4,
  offset: 1.5,
} as const

/** Holders at or above this q are "ahead of you" in the exit queue. */
export const AHEAD_Q = 0.5

export interface ScenarioParams {
  /** Added to z for every holder. */
  bias: number
  /**
   * Share of each ahead-seller's expected sell that hits the pools before your stop order can
   * execute (the first wave). Insiders rarely dump everything in one block; arbitrage and new
   * buyers refill between waves.
   */
  firstWaveShare: number
  description: string
}

export const SCENARIOS: Record<Scenario, ScenarioParams> = {
  calm: { bias: -1, firstWaveShare: 0.05, description: 'Normal trading. Only the most motivated holders sell first.' },
  insiders: { bias: 0, firstWaveShare: 0.15, description: 'Profitable insiders start taking profit. The default for Exit Score and safe size.' },
  panic: { bias: 1, firstWaveShare: 0.35, description: 'Everyone in profit rushes for the exit at once.' },
}

/** Concentrated-liquidity pools are modelled as constant product with this share of their reserve as usable depth. */
export const DEPTH_FACTOR_CONCENTRATED = 0.6

/** Swap fee by DEX id when the pool does not report one (CoinGecko's pool list omits it). */
export const FEE_BY_DEX: Record<string, number> = {
  'pump-fun': 1.0,
  pumpswap: 0.25,
  raydium: 0.25,
  'raydium-cpmm': 0.25,
  'raydium-clmm': 0.25,
  'raydium-launchlab': 1.0,
  orca: 0.3,
  meteora: 0.25,
  'meteora-damm-v2': 0.25,
  'meteora-dlmm': 0.2,
  'meteora-dlmm-pro': 0.2,
  'meteora-dbc': 1.0,
}
export const DEFAULT_FEE_PCT = 0.25

/** DEX ids whose liquidity is concentrated (bins / ticks), so CPMM is an approximation. */
export const CONCENTRATED_DEXES = new Set(['orca', 'raydium-clmm', 'meteora-dlmm', 'meteora-dlmm-pro', 'meteora-damm-v2'])
/** DEX ids that are launch bonding curves. */
export const CURVE_DEXES = new Set(['pump-fun', 'meteora-dbc', 'raydium-launchlab', 'moonshot', 'bonk'])

/** Pools whose price is this far (%) from the deepest pool's are stale or mispriced: shown, not modelled. */
export const MAX_PRICE_DEVIATION_PCT = 15

/** Pools smaller than this are shown on the map but left out of the replay (dust). */
export const MIN_POOL_RESERVE_USD = 500

/** A TP tranche may move the price at most this much; bigger sells are split. */
export const TRANCHE_MAX_IMPACT_PCT = 2

/** Guard: after a qualifying insider sell, the stop moves up to price × (1 − this). */
export const GUARD_TIGHTEN_PCT = 10

/** Size used for the Exit Score (a small, typical retail entry) and its stop. */
export const SCORE_SIZE_USD = 100
export const SCORE_STOP_PCT = 20
