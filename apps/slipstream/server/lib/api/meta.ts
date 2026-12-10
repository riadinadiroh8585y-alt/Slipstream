import type { Methodology, PublicConfig, Status } from '@slipstream/shared'
import { CONCENTRATED_DEXES, DEFAULT_FEE_PCT, DEPTH_FACTOR_CONCENTRATED, EXIT_SCORE_FORMULA, FEE_BY_DEX, Q_WEIGHTS, SCENARIOS, TRANCHE_MAX_IMPACT_PCT, WEIGHTS_VERSION } from '@slipstream/sim'
import type { Deps } from '../deps.ts'
import { JOBS } from '../jobs/index.ts'
import { jobStatuses } from '../jobs/scheduler.ts'

export const ASSUMPTIONS = [
  'Each pool is modelled as constant product (x·y = k) from its CoinGecko reserve and price: half the reserve on each side.',
  `Concentrated-liquidity pools (${[...CONCENTRATED_DEXES].join(', ')}) keep ${DEPTH_FACTOR_CONCENTRATED * 100}% of their reserve as usable depth and are flagged as approximate.`,
  'The other side of each pool is valued in USD and assumed stable during the replay (seconds to minutes).',
  'Buys and sells are split into 40 chunks, each routed to the best-priced pool, as an aggregator would.',
  'Only the top 40 holders are modelled individually; the rest of the supply is diffuse retail that is not ahead of you.',
  'Liquidity-pool and pool-vault accounts are excluded from the queue: their balance is liquidity, not a seller.',
  'Holders with q ≥ 0.5 are "ahead of you": they sell a first wave (a share of q × holding) before your stop executes.',
  'If the price is still above your stop after that wave, scattered selling takes it to the stop; then your stop sells everything.',
  'Swap fees come from the pool when reported, otherwise from a per-DEX table.',
  'When CoinGecko has no top holders yet (young tokens), the queue falls back to the developer share and the top-10 aggregate without PnL, marked "reduced accuracy".',
]

export function methodology(): Methodology {
  return {
    weightsVersion: WEIGHTS_VERSION,
    weights: { ...Q_WEIGHTS },
    scenarios: Object.entries(SCENARIOS).map(([scenario, s]) => ({ scenario: scenario as keyof typeof SCENARIOS, bias: s.bias, firstWaveShare: s.firstWaveShare, description: s.description })),
    depthFactorConcentrated: DEPTH_FACTOR_CONCENTRATED,
    defaultFeePct: DEFAULT_FEE_PCT,
    feeByDex: { ...FEE_BY_DEX },
    trancheMaxImpactPct: TRANCHE_MAX_IMPACT_PCT,
    exitScoreFormula: EXIT_SCORE_FORMULA,
    assumptions: ASSUMPTIONS,
  }
}

export async function status(deps: Deps): Promise<Status> {
  return {
    ok: true,
    version: deps.version,
    plan: deps.cfg.COINGECKO_PLAN,
    coingecko: Boolean(deps.coingecko),
    jobs: await jobStatuses(deps, JOBS),
    coingeckoCallsThisProcess: deps.usage.calls,
  }
}

export function publicConfig(deps: Deps): PublicConfig {
  return {
    liveTradingEnabled: deps.cfg.LIVE_TRADING_ENABLED && Boolean(deps.jupiter),
    liveMaxSizeUsd: deps.cfg.LIVE_MAX_SIZE_USD,
    paperStartingCashUsd: deps.cfg.PAPER_STARTING_CASH_USD,
    jupiterEnabled: Boolean(deps.jupiter),
    solanaCluster: 'mainnet',
  }
}
