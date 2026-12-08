import { Hono } from 'hono'
import { z } from 'zod'
import type { ExitQueue, JupiterCheck, SimResult, TrendingToken } from '@eq/shared'
import { buildQueue, buy, clonePools, exitScore, firstWave, lossCurve, marketPrice, maxSafeSize, modelPools, replay, WEIGHTS_VERSION, type Market } from '@eq/sim'
import type { AppEnv } from '../auth/session.ts'
import { liquidityMap, loadMarket, requireCoinGecko, tokenHeader, type TokenMarket } from '../data/market.ts'
import { parseCloses, parseTrendingPools } from '../data/parse.ts'
import type { Deps } from '../deps.ts'
import { badRequest } from '../errors.ts'
import { toBaseUnits, USDC_DECIMALS, USDC_MINT } from '../jupiter.ts'
import { rateLimit } from '../middleware/rateLimit.ts'
import { addressParam } from './params.ts'
import { parseBody } from './auth.ts'

/** Exit Scores computed in the last 30 minutes, shown on the trending list without extra calls. */
const recentScores = new Map<string, { score: number | null; at: number }>()
const SCORE_TTL_MS = 30 * 60_000

function remember(mint: string, score: number | null) {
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

const SimBody = z.object({
  mint: z.string(),
  sizeUsd: z.number().min(10).max(50_000),
  stopPct: z.number().min(0.5).max(95),
  scenario: z.enum(['calm', 'insiders', 'panic']),
  maxLossPct: z.number().min(1).max(95),
})

/** Same buy through Jupiter (all routes, live): an independent check of our entry model. */
async function jupiterCheck(deps: Deps, m: TokenMarket, sizeUsd: number, modelTokens: number): Promise<JupiterCheck | null> {
  if (!deps.jupiter || m.token.decimals === null) return null
  try {
    const quote = await Promise.race([
      deps.jupiter.quote(USDC_MINT, m.mint, toBaseUnits(sizeUsd, USDC_DECIMALS)),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 5_000)),
    ])
    const quotedTokens = Number(quote.outAmount) / 10 ** m.token.decimals
    if (!(quotedTokens > 0)) return null
    return { quotedTokens, modelTokens, diffPct: (modelTokens / quotedTokens - 1) * 100, router: quote.router, inputMint: USDC_MINT }
  } catch {
    return null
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

export function tokenRoutes(deps: Deps) {
  const app = new Hono<AppEnv>()
  const limited = rateLimit({ perMinute: deps.cfg.SIM_PER_MINUTE, trustProxy: deps.cfg.TRUST_PROXY })
  const market = (mint: string) => loadMarket(requireCoinGecko(deps.coingecko), addressParam(mint, 'token address'))

  app.get('/tokens/:mint', limited, async (c) => {
    const header = tokenHeader(await market(c.req.param('mint')))
    remember(header.mint, header.exitScore)
    return c.json(header)
  })

  app.get('/tokens/:mint/liquidity', limited, async (c) => c.json(liquidityMap(await market(c.req.param('mint')))))

  app.get('/tokens/:mint/queue', limited, async (c) => c.json(exitQueue(await market(c.req.param('mint')))))

  /** 24h price line of the deepest pool (15-minute closes). */
  app.get('/tokens/:mint/chart', limited, async (c) => {
    const m = await market(c.req.param('mint'))
    const main = m.pools.find((p) => p.tokenIsBase)
    if (!main) return c.json({ pool: null, points: [] })
    const res = await requireCoinGecko(deps.coingecko).poolOhlcv(main.address, 'minute', { aggregate: 15, limit: 96 })
    return c.json({ pool: main.address, points: res ? parseCloses(res.data) : [], source: res ? { endpoint: res.endpoint, fetchedAt: res.fetchedAt } : null })
  })

  app.post('/simulate', limited, async (c) => {
    const req = await parseBody(c, SimBody)
    const m = await market(req.mint)
    if (m.model.length === 0) throw badRequest('This token has no pool deep enough to simulate.', 'no_liquidity')
    const result = simulate(m, req)
    const body: SimResult = { ...result, jupiterCheck: await jupiterCheck(deps, m, req.sizeUsd, result.entry.tokens) }
    return c.json(body)
  })

  app.get('/trending', limited, async (c) => {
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
    return c.json({ items: out, source: { endpoint: res.endpoint, fetchedAt: res.fetchedAt } })
  })

  return app
}

export type { Market }
