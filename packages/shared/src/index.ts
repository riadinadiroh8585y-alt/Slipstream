/**
 * Response and request types shared by the API and the web app. Every number a screen shows comes
 * from one of these, and every data set carries the CoinGecko endpoints it was computed from.
 */

export interface ApiError {
  error: string
  code: string
}

/** Where a number came from: CoinGecko path (no host, no key) and fetch time. */
export interface SourceRef {
  endpoint: string
  fetchedAt: string
}

export type Scenario = 'calm' | 'insiders' | 'panic'
export const SCENARIOS: Scenario[] = ['calm', 'insiders', 'panic']

/** How a pool's depth is modelled: constant product, concentrated liquidity (approximated), or a launch curve. */
export type PoolKind = 'cpmm' | 'concentrated' | 'curve'

/** "full" when top holders + PnL were available, "reduced" when the queue fell back to /info aggregates. */
export type Accuracy = 'full' | 'reduced'

// ---------- Tokens ----------

export interface TokenHeader {
  mint: string
  symbol: string
  name: string
  image: string | null
  priceUsd: number | null
  fdvUsd: number | null
  marketCapUsd: number | null
  liquidityUsd: number
  volume24hUsd: number | null
  priceChange24hPct: number | null
  ageHours: number | null
  gtScore: number | null
  devHoldingPct: number | null
  top10Pct: number | null
  holders: number | null
  mintAuthority: boolean | null
  freezeAuthority: boolean | null
  mainPool: string | null
  exitScore: number | null
  accuracy: Accuracy
  sources: SourceRef[]
}

export interface LiquidityPool {
  address: string
  dex: string
  name: string
  kind: PoolKind
  reserveUsd: number
  share: number
  priceUsd: number
  baseReserve: number
  quoteReserveUsd: number
  feePct: number
  /** True when the depth is an approximation (concentrated liquidity or a launch curve). */
  approx: boolean
  /** False for dust pools and pools priced far from the main pool: shown, but not used in the replay. */
  modelled: boolean
  createdAt: string | null
}

export interface LiquidityMap {
  mint: string
  totalReserveUsd: number
  pools: LiquidityPool[]
  sources: SourceRef[]
}

export type HolderRole = 'developer' | 'early' | 'holder' | 'aggregate'

export interface QueueHolder {
  rank: number
  address: string
  label: string | null
  role: HolderRole
  pctSupply: number
  tokens: number
  valueUsd: number
  unrealizedPnlPct: number | null
  soldLastHourUsd: number
  /** Sell probability 0–1 in the "insiders exit" scenario. */
  q: number
  reasons: string[]
}

export interface ExitQueue {
  mint: string
  holders: QueueHolder[]
  excluded: { address: string; label: string | null; pctSupply: number; reason: string }[]
  /** Expected first-wave sell supply (q ≥ 0.5 sellers, insiders scenario) in % of supply and USD. */
  expectedSellSupplyPct: number
  expectedSellUsd: number
  coverage: string
  accuracy: Accuracy
  weightsVersion: string
  sources: SourceRef[]
}

// ---------- Simulation ----------

export interface SimRequest {
  mint: string
  sizeUsd: number
  stopPct: number
  scenario: Scenario
  maxLossPct: number
}

export interface LossPoint {
  sizeUsd: number
  naiveLossPct: number
  realisticLossPct: number
}

export interface JupiterCheck {
  /** Tokens Jupiter quoted for the same USD input (all routes, live). */
  quotedTokens: number
  /** Tokens our model expects for the entry. */
  modelTokens: number
  /** (model − quoted) / quoted, in %. Positive = our model is more optimistic than Jupiter. */
  diffPct: number
  router: string | null
  inputMint: string
}

export interface SimResult {
  mint: string
  sizeUsd: number
  stopPct: number
  scenario: Scenario
  entry: { spotPriceUsd: number; avgPriceUsd: number; impactPct: number; tokens: number }
  naive: { exitPriceUsd: number; lossPct: number }
  realistic: {
    exitPriceUsd: number
    lossPct: number
    slippagePct: number
    sellersAhead: number
    usdAhead: number
  }
  exitScore: number
  /** Largest size whose realistic loss stays within maxLossPct (insiders scenario); null if none. */
  maxSafeSizeUsd: number | null
  maxLossPct: number
  curve: LossPoint[]
  byScenario: { scenario: Scenario; realisticLossPct: number }[]
  jupiterCheck: JupiterCheck | null
  /** True when Jupiter had not answered yet: the quote keeps loading server-side; ask again shortly. */
  jupiterPending?: boolean
  accuracy: Accuracy
  assumptions: string[]
  computedAt: string
  sources: SourceRef[]
}

// ---------- Plans & trading ----------

export type PlanMode = 'paper' | 'live'

/** Smallest plan size per mode. Live plans may be tiny so a first mainnet test can risk $1. */
export const PLAN_MIN_SIZE_USD: Record<PlanMode, number> = { paper: 10, live: 1 }
export type PlanStatus = 'draft' | 'active' | 'closed' | 'cancelled'
export type OrderKind = 'entry' | 'tp' | 'sl' | 'exit'
export type OrderStatus = 'planned' | 'pending' | 'filled' | 'cancelled'

export interface TpLevel {
  multiple: number
  sellPct: number
}

export interface PlanRequest {
  mint: string
  sizeUsd: number
  maxLossPct: number
  tp: TpLevel[]
  mode: PlanMode
}

export interface Order {
  id: string
  kind: OrderKind
  triggerPriceUsd: number | null
  sellPct: number
  status: OrderStatus
  expectedFillUsd: number | null
  filledPriceUsd: number | null
  filledAt: string | null
  tx: string | null
  note: string | null
}

export interface GuardEvent {
  id: string
  at: string
  wallet: string
  label: string | null
  soldUsd: number
  unrealizedPnlPct: number | null
  action: string
  tx: string | null
}

export interface Plan {
  id: string
  wallet: string
  mint: string
  symbol: string
  mode: PlanMode
  status: PlanStatus
  sizeUsd: number
  maxLossPct: number
  entryPriceUsd: number | null
  tokens: number | null
  slTriggerPriceUsd: number | null
  lastPriceUsd: number | null
  pnlPct: number | null
  createdAt: string
  orders: Order[]
  events: GuardEvent[]
  sim: Pick<SimResult, 'exitScore' | 'realistic' | 'naive' | 'maxSafeSizeUsd'> | null
}

export interface PlanDraft {
  plan: Plan
  /** Stop-loss trigger (in % below entry) solved so the expected realistic fill ≈ −maxLossPct. */
  slTriggerPct: number
  slNote: string
}

/** An unsigned transaction for the user's wallet to sign (Jupiter Swap v2). */
export interface SwapToSign {
  purpose: 'entry_swap' | 'exit_swap'
  requestId: string
  transaction: string
  inAmount: string
  outAmount: string
  inputMint: string
  outputMint: string
}

export interface SwapResult {
  purpose: SwapToSign['purpose']
  status: 'Success' | 'Failed'
  signature: string | null
  error: string | null
}

export interface PaperPosition {
  planId: string
  mint: string
  symbol: string
  tokens: number
  avgPriceUsd: number
  markPriceUsd: number | null
  valueUsd: number | null
  pnlPct: number | null
}

export interface Portfolio {
  wallet: string
  cashUsd: number
  startingCashUsd: number
  realizedPnlUsd: number
  positions: PaperPosition[]
  plans: Plan[]
}

// ---------- Accuracy & meta ----------

export interface AccuracyPoint {
  predictedPct: number
  actualPct: number
  dex: string
  sizeUsd: number
}

export interface AccuracyReport {
  samples: number
  meanAbsErrPct: number | null
  medianAbsErrPct: number | null
  byDex: { dex: string; samples: number; meanAbsErrPct: number }[]
  points: AccuracyPoint[]
  updatedAt: string | null
}

export interface TrendingToken {
  mint: string
  symbol: string
  name: string
  pool: string
  dex: string
  priceUsd: number | null
  liquidityUsd: number | null
  volume24hUsd: number | null
  priceChange24hPct: number | null
  /** Exit Score if this token was analysed in the last 30 minutes (the token page computes it live). */
  exitScore: number | null
  /** Average-price impact of a $1,000 buy in the trending pool alone (fees included), in %. */
  buyImpact1kPct: number | null
}

export interface SessionDto {
  wallet: string | null
  csrf: string
}

export interface ChallengeDto {
  challenge_id: string
  message: string
}

export interface PublicConfig {
  liveTradingEnabled: boolean
  liveMaxSizeUsd: number
  paperStartingCashUsd: number
  jupiterEnabled: boolean
  solanaCluster: 'mainnet'
}

export interface JobStatus {
  name: string
  enabled: boolean
  schedule: string
  lastRunAt: string | null
  lastOk: boolean | null
  lastError: string | null
}

export interface Status {
  ok: boolean
  version: string
  plan: string
  coingecko: boolean
  jobs: JobStatus[]
  coingeckoCallsThisProcess: number
}

export interface Methodology {
  weightsVersion: string
  weights: Record<string, number>
  scenarios: { scenario: Scenario; bias: number; firstWaveShare: number; description: string }[]
  depthFactorConcentrated: number
  defaultFeePct: number
  feeByDex: Record<string, number>
  trancheMaxImpactPct: number
  exitScoreFormula: string
  assumptions: string[]
}
