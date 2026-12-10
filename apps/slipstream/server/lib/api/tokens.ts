import { z } from 'zod'
import { isSolanaAddress } from '@slipstream/core'
import type { ExitQueue, JupiterCheck, SimResult, TrendingToken } from '@slipstream/shared'
import { buildQueue, buy, clonePools, exitScore, firstWave, lossCurve, marketPrice, maxSafeSize, modelPools, replay, WEIGHTS_VERSION, type Market } from '@slipstream/sim'
import { liquidityMap, loadMarket, requireCoinGecko, tokenHeader, type TokenMarket } from '../data/market.ts'
import { parseCloses, parseTrendingPools } from '../data/parse.ts'
import type { Deps } from '../deps.ts'
import { badRequest, notFound } from '../errors.ts'
import { toBaseUnits, USDC_DECIMALS, USDC_MINT } from '../jupiter.ts'
import { addressParam } from './params.ts'

/** Exit Scores computed in the last 30 minutes, shown on the trending list without extra calls. */
const recentScores = new Map<string, { score: number | null; at: number }>()
const SCORE_TTL_MS = 30 * 60_000

export function remember(mint: string, score: number | null) {
  recentScores.set(mint, { score, at: Date.now() })
  if (recentScores.size > 1000) recentScores.delete(recentScores.keys().next().value!)
}

export function exitQueue(m: TokenMarket): ExitQueue {
  const { holders, excluded } = buildQueue(m.holders, m.market.ctx, 'insiders')
  for (const h of holders) {
    const realized = m.realizedByWallet.get(h.address)
    if (realized !== undefined && realized > 1000) h.reasons.push(`already took $${Math.round(realized).toLocaleString('en-US')} profit`)
  }
  const wave = firstWave(m.holders, m.market.ctx, 'insiders')
  const price = m.token.priceUsd ?? m.pools[0]?.tokenPriceUsd ?? 0
  const supply = m.token.supply ?? 0
  const waveTokens = wave.reduce((s, w) => s + w.tokens, 0)
  return {
    mint: m.mint,
    holders,
    excluded,
    expectedSellSupplyPct: supply > 0 ? (waveTokens / supply) * 100 : 0,
    expectedSellUsd: waveTokens * price,
    coverage: m.accuracy === 'full' ? `top ${m.holders.length} holders` : 'developer + top-10 aggregate',
    accuracy: m.accuracy,
    weightsVersion: WEIGHTS_VERSION,
    sources: m.sources.filter((s) => /top_holders|top_traders|trades|info/.test(s.endpoint)),
  }
}

export const SimBody = z.object({
  mint: z.string(),
  sizeUsd: z.number().min(10).max(50_000),
  stopPct: z.number().min(0.5).max(95),
  scenario: z.enum(['calm', 'insiders', 'panic']),
  maxLossPct: z.number().min(1).max(95),
})

/** Same buy through Jupiter (all routes, live): an independent check of our entry model. */
export async function jupiterCheck(deps: Deps, m: TokenMarket, sizeUsd: number, modelTokens: number): Promise<JupiterCheck | null> {
  if (!deps.jupiter || m.token.decimals === null) return null
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const quote = await Promise.race([
      deps.jupiter.quote(USDC_MINT, m.mint, toBaseUnits(sizeUsd, USDC_DECIMALS)),
      new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('timeout')), 5_000))),
    ])
    const quotedTokens = Number(quote.outAmount) / 10 ** m.token.decimals
    if (!(quotedTokens > 0)) return null
    return { quotedTokens, modelTokens, diffPct: (modelTokens / quotedTokens - 1) * 100, router: quote.router, inputMint: USDC_MINT }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

export function simulate(m: TokenMarket, req: z.infer<typeof SimBody>): Omit<SimResult, 'jupiterCheck'> {
  const r = replay(m.market, { sizeUsd: req.sizeUsd, stopPct: req.stopPct, scenario: req.scenario })
  const total = m.pools.reduce((s, p) => s + p.reserveUsd, 0)
  const score = exitScore(m.market, total, m.info?.developerHoldingPct ?? null)
  remember(m.mint, score)
  return {
    mint: m.mint,
    sizeUsd: req.sizeUsd,
    stopPct: req.stopPct,
    scenario: req.scenario,
    entry: { spotPriceUsd: r.spotPriceUsd, avgPriceUsd: r.entryAvgPriceUsd, impactPct: r.entryImpactPct, tokens: r.tokens },
    naive: { exitPriceUsd: r.triggerPriceUsd, lossPct: r.naiveLossPct },
    realistic: { exitPriceUsd: r.realisticExitPriceUsd, lossPct: r.realisticLossPct, slippagePct: r.slippagePct, sellersAhead: r.sellersAhead, usdAhead: r.usdAhead },
    exitScore: score,
    maxSafeSizeUsd: maxSafeSize(m.market, req.stopPct, req.maxLossPct),
    maxLossPct: req.maxLossPct,
    curve: lossCurve(m.market, req.stopPct, req.scenario),
    byScenario: (['calm', 'insiders', 'panic'] as const).map((scenario) => ({
      scenario,
      realisticLossPct: replay(m.market, { sizeUsd: req.sizeUsd, stopPct: req.stopPct, scenario }).realisticLossPct,
    })),
    accuracy: m.accuracy,
    assumptions: [
      `${m.model.length} of ${m.pools.length} pools modelled (pools under $500 are dust)`,
      ...(m.model.some((p) => p.approx) ? ['Concentrated or curve pools approximated as constant product'] : []),
      m.accuracy === 'full' ? `Queue from the top ${m.holders.length} holders with PnL` : 'Reduced accuracy: no per-holder PnL yet, queue from aggregates',
      'Swap fees from a per-DEX table (CoinGecko does not report them for these pools)',
    ],
    computedAt: new Date().toISOString(),
    sources: m.sources,
  }
}

export type SimRequestBody = z.infer<typeof SimBody>

/** Loads the market of a validated mint (throws 400 on a bad address, 503 without a CoinGecko key). */
export const marketOf = (deps: Deps, mint: string | undefined) =>
  loadMarket(requireCoinGecko(deps.coingecko), addressParam(mint ?? '', 'token address'))

export async function header(deps: Deps, mint: string | undefined) {
  const h = tokenHeader(await marketOf(deps, mint))
  remember(h.mint, h.exitScore)
  return h
}

export const liquidity = async (deps: Deps, mint: string | undefined) => liquidityMap(await marketOf(deps, mint))
export const queue = async (deps: Deps, mint: string | undefined) => exitQueue(await marketOf(deps, mint))

/** 24h price line of the deepest pool (15-minute closes). */
export async function chart(deps: Deps, mint: string | undefined) {
  const m = await marketOf(deps, mint)
  const main = m.pools.find((p) => p.tokenIsBase)
  if (!main) return { pool: null, points: [] as [number, number][], source: null }
  const res = await requireCoinGecko(deps.coingecko).poolOhlcv(main.address, 'minute', { aggregate: 15, limit: 96 })
  return { pool: main.address, points: res ? parseCloses(res.data) : [], source: res ? { endpoint: res.endpoint, fetchedAt: res.fetchedAt } : null }
}

export async function simulateRequest(deps: Deps, req: SimRequestBody): Promise<SimResult> {
  const m = await marketOf(deps, req.mint)
  if (m.model.length === 0) throw badRequest('This token has no pool deep enough to simulate.', 'no_liquidity')
  const result = simulate(m, req)
  // Jupiter sometimes takes seconds to route a new amount. The simulation doesn't wait for it: after
  // JUPITER_WAIT_MS the result goes out without the cross-check, the quote keeps loading (it is
  // cached per amount), and the client asks again to pick it up.
  const check = jupiterCheck(deps, m, req.sizeUsd, result.entry.tokens)
  let timer: ReturnType<typeof setTimeout> | undefined
  const early = await Promise.race([check, new Promise<'pending'>((r) => (timer = setTimeout(() => r('pending'), JUPITER_WAIT_MS)))])
  clearTimeout(timer)
  if (early === 'pending') return { ...result, jupiterCheck: null, jupiterPending: true }
  return { ...result, jupiterCheck: early }
}

const JUPITER_WAIT_MS = 1_200

export async function trending(deps: Deps) {
  const cg = requireCoinGecko(deps.coingecko)
  const res = await cg.trendingPools()
  const seen = new Set<string>()
  const out: TrendingToken[] = []
  for (const p of parseTrendingPools(res.data)) {
    if (seen.has(p.mint) || p.mint === 'So11111111111111111111111111111111111111112') continue
    seen.add(p.mint)
    const pools = modelPools([{ address: p.pool, dex: p.dex, name: p.symbol, reserveUsd: p.reserveUsd ?? 0, tokenPriceUsd: p.priceUsd ?? 0 }])
    let buyImpact1kPct: number | null = null
    if (pools.length) {
      const ps = clonePools(pools)
      const spot = marketPrice(ps)
      buyImpact1kPct = (1_000 / buy(ps, 1_000) / spot - 1) * 100
    }
    const cached = recentScores.get(p.mint)
    out.push({
      mint: p.mint,
      symbol: p.symbol,
      name: p.name,
      pool: p.pool,
      dex: p.dex,
      priceUsd: p.priceUsd,
      liquidityUsd: p.reserveUsd,
      volume24hUsd: p.volume24hUsd,
      priceChange24hPct: p.priceChange24hPct,
      exitScore: cached && Date.now() - cached.at < SCORE_TTL_MS ? cached.score : null,
      buyImpact1kPct,
    })
    if (out.length >= 12) break
  }
  return { items: out, source: { endpoint: res.endpoint, fetchedAt: res.fetchedAt } }
}

export type { Market }

/** Quote-side mints: a pool against one of these is a pool of the *other* token. */
const QUOTE_MINTS = new Set([
  'So11111111111111111111111111111111111111112', // wSOL
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
])
const RESOLVE_TTL_MS = 60 * 60_000

const mintOf = (rel: unknown): string | null => {
  const id = (rel as { data?: { id?: unknown } } | undefined)?.data?.id
  return typeof id === 'string' && id.startsWith('solana_') ? id.slice('solana_'.length) : null
}

/**
 * Turns whatever address a link carried into a token mint. GeckoTerminal and DexScreener links
 * name the pool (pair), not the token: for those, the pool's non-quote side is the token.
 */
type PoolRel = { attributes?: { address?: unknown }; relationships?: { base_token?: unknown; quote_token?: unknown } }

/** The token side of a pool: the side that is not SOL or a stablecoin. */
function tokenSide(pool: PoolRel | undefined): string | null {
  const base = mintOf(pool?.relationships?.base_token)
  const quote = mintOf(pool?.relationships?.quote_token)
  return base && !QUOTE_MINTS.has(base) ? base : quote && !QUOTE_MINTS.has(quote) ? quote : base
}

/**
 * Turns whatever address a link carried into a token mint.
 * - GeckoTerminal and DexScreener links name the pool (pair), not the token: the token is the
 *   pool's non-quote side.
 * - DexScreener writes Solana addresses in lower case, which breaks base58: CoinGecko's pool search
 *   is case-insensitive, so it finds the real address.
 */
export async function resolveAddress(deps: Deps, address: string | undefined): Promise<{ mint: string; kind: 'token' | 'pool' }> {
  const a = (address ?? '').trim()
  const lower = /^[0-9a-z]{32,44}$/.test(a)
  if (!isSolanaAddress(a) && !lower) throw badRequest('That is not a valid Solana address.', 'bad_address')
  const cg = requireCoinGecko(deps.coingecko)

  if (isSolanaAddress(a)) {
    if (await cg.getOrNull(`/onchain/networks/solana/tokens/${a}`, {}, RESOLVE_TTL_MS)) return { mint: a, kind: 'token' }
    const pool = await cg.getOrNull<{ data?: PoolRel }>(`/onchain/networks/solana/pools/${a}`, {}, RESOLVE_TTL_MS)
    const mint = tokenSide(pool?.data?.data)
    if (mint) return { mint, kind: 'pool' }
  }

  if (lower) {
    const found = await cg.getOrNull<{ data?: PoolRel[] }>(`/onchain/search/pools`, { query: a, network: 'solana' }, RESOLVE_TTL_MS)
    const pools = found?.data?.data ?? []
    const pool = pools.find((p) => String(p.attributes?.address ?? '').toLowerCase() === a)
    const mint = pool ? tokenSide(pool) : null
    if (mint) return { mint, kind: 'pool' }
    // a lower-cased token address: any of its pools names it
    for (const p of pools) {
      for (const side of [mintOf(p.relationships?.base_token), mintOf(p.relationships?.quote_token)]) {
        if (side && side.toLowerCase() === a) return { mint: side, kind: 'token' }
      }
    }
  }
  throw notFound('No Solana token or pool with this address on CoinGecko.')
}
