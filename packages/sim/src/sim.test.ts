import { describe, expect, it } from 'vitest'
import { atPrice, buy, clonePools, marketPrice, modelPools, sell, toModelPool, type PoolInput } from './amm.ts'
import { solveStop, takeProfitTranches, tightenedStop } from './plan.ts'
import { buildQueue, firstWave, sellProbability, type HolderInput, type QueueContext } from './queue.ts'
import { exitScore, lossCurve, maxSafeSize, replay, type Market } from './simulator.ts'
import { TRANCHE_MAX_IMPACT_PCT } from './weights.ts'

// Synthetic market (shapes from the probe, values invented): one main CPMM pool + one DLMM pool.
const PRICE = 0.002
const pools: PoolInput[] = [
  { address: 'PoolMain', dex: 'pumpswap', name: 'TKN / SOL', reserveUsd: 300_000, tokenPriceUsd: PRICE },
  { address: 'PoolDlmm', dex: 'meteora-dlmm-pro', name: 'TKN / SOL', reserveUsd: 60_000, tokenPriceUsd: PRICE },
  { address: 'Dust', dex: 'meteora', name: 'TKN / USDC', reserveUsd: 100, tokenPriceUsd: PRICE },
]
const SUPPLY = 1_000_000_000
const holder = (address: string, pct: number, pnl: number | null, extra: Partial<HolderInput> = {}): HolderInput => ({
  address,
  label: null,
  pctSupply: pct,
  tokens: (SUPPLY * pct) / 100,
  valueUsd: ((SUPPLY * pct) / 100) * PRICE,
  unrealizedPnlPct: pnl,
  buyCount: 5,
  sellCount: 0,
  ...extra,
})
const holders: HolderInput[] = [
  holder('PoolMain', 8, null, { label: 'LP' }),
  holder('Dev', 6, 1450),
  holder('Whale', 4, 600),
  holder('Flat', 3, 2),
  holder('Loser', 2, -40),
]
const ctx: QueueContext = { developer: 'Dev', poolAddresses: new Set(['PoolMain', 'PoolDlmm']), soldLastHourUsd: new Map([['Whale', 5_000]]) }
const market: Market = { pools: modelPools(pools), holders, ctx }
const empty: Market = { pools: modelPools(pools), holders: [], ctx: { ...ctx, soldLastHourUsd: new Map() } }

describe('amm', () => {
  it('derives reserves from reserve USD and price, and drops dust pools', () => {
    const p = toModelPool(pools[0]!)!
    expect(p.quote).toBe(150_000)
    expect(p.base * PRICE).toBeCloseTo(150_000)
    expect(p.kind).toBe('cpmm')
    expect(market.pools.map((x) => x.address)).toEqual(['PoolMain', 'PoolDlmm'])
    expect(market.pools[1]!.approx).toBe(true)
  })

  it('a buy then a sell of the same tokens loses only fees and impact, never gains', () => {
    const ps = clonePools(market.pools)
    const tokens = buy(ps, 1_000)
    const back = sell(ps, tokens)
    expect(back).toBeLessThan(1_000)
    expect(back).toBeGreaterThan(980)
  })

  it('keeps k when re-pricing pools', () => {
    const moved = atPrice(market.pools, PRICE * 2)
    for (const [i, p] of moved.entries()) {
      const before = market.pools[i]!
      expect(p.base * p.quote).toBeCloseTo(before.base * before.quote, 0)
    }
    expect(marketPrice(moved)).toBeCloseTo(PRICE * 2)
  })
})

describe('queue', () => {
  it('excludes LP and pool accounts and ranks the developer in profit first', () => {
    const q = buildQueue(holders, ctx)
    expect(q.excluded.map((e) => e.address)).toEqual(['PoolMain'])
    expect(q.holders[0]!.address).toBe('Dev')
    expect(q.holders[0]!.reasons[0]).toBe('developer wallet')
    expect(q.holders.find((h) => h.address === 'Whale')!.reasons.join(' ')).toContain('sold $5,000')
  })

  it('panic raises and calm lowers every sell probability', () => {
    const h = holders[2]!
    const calm = sellProbability(h, ctx, 'calm').q
    const ins = sellProbability(h, ctx, 'insiders').q
    const panic = sellProbability(h, ctx, 'panic').q
    expect(calm).toBeLessThan(ins)
    expect(ins).toBeLessThan(panic)
  })

  it('only q ≥ 0.5 holders are in the first wave', () => {
    const wave = firstWave(holders, ctx, 'insiders')
    expect(wave.map((w) => w.address)).toEqual(['Dev', 'Whale'])
  })
})

describe('simulator', () => {
  it('realistic loss is never better than the naive stop', () => {
    for (const scenario of ['calm', 'insiders', 'panic'] as const) {
      for (const size of [50, 500, 5_000]) {
        const r = replay(market, { sizeUsd: size, stopPct: 20, scenario })
        expect(r.realisticLossPct).toBeGreaterThanOrEqual(r.naiveLossPct)
        expect(r.realisticExitPriceUsd).toBeLessThanOrEqual(r.triggerPriceUsd)
      }
    }
  })

  it('sellers ahead make the realistic loss worse than in an empty market', () => {
    const withQueue = replay(market, { sizeUsd: 500, stopPct: 20, scenario: 'insiders' })
    const alone = replay(empty, { sizeUsd: 500, stopPct: 20, scenario: 'insiders' })
    expect(withQueue.sellersAhead).toBe(2)
    expect(withQueue.usdAhead).toBeGreaterThan(0)
    expect(withQueue.realisticLossPct).toBeGreaterThan(alone.realisticLossPct)
  })

  it('loss grows with size', () => {
    // Without sellers ahead, a bigger position can only mean more slippage.
    const alone = lossCurve(empty, 20, 'insiders')
    for (let i = 1; i < alone.length; i++) expect(alone[i]!.realisticLossPct).toBeGreaterThanOrEqual(alone[i - 1]!.realisticLossPct - 1e-9)
    // With sellers ahead, your own buy adds depth they sell into, so small sizes may wobble; the trend still rises.
    const queued = lossCurve(market, 20, 'insiders')
    expect(queued.at(-1)!.realisticLossPct).toBeGreaterThan(queued[0]!.realisticLossPct)
  })

  it('max safe size respects the loss limit', () => {
    const safe = maxSafeSize(empty, 20, 30)
    expect(safe).not.toBeNull()
    expect(replay(empty, { sizeUsd: safe!, stopPct: 20, scenario: 'insiders' }).realisticLossPct).toBeLessThanOrEqual(30)
    expect(maxSafeSize(market, 20, 5)).toBeNull() // a 20% stop can never keep the loss under 5%
  })

  it('Exit Score is 0–100 and lower when insiders are about to sell', () => {
    const risky = exitScore(market, 360_000, 6)
    const clean = exitScore(empty, 360_000, 0)
    expect(risky).toBeGreaterThanOrEqual(0)
    expect(clean).toBeLessThanOrEqual(100)
    expect(risky).toBeLessThan(clean)
  })
})

describe('plan', () => {
  it('solves the stop so the realistic fill lands at the loss limit', () => {
    const s = solveStop(empty, 500, 30)
    expect(s.achievable).toBe(true)
    expect(s.stopPct).toBeLessThanOrEqual(30)
    expect(s.expectedLossPct).toBeLessThanOrEqual(30.01)
    expect(s.expectedLossPct).toBeGreaterThan(29)
  })

  it('reports when no stop can meet the limit', () => {
    expect(solveStop(market, 5_000, 1).achievable).toBe(false)
  })

  it('splits take-profits so each tranche stays within the impact limit', () => {
    const tranches = takeProfitTranches(market, 20_000, [{ multiple: 2, sellPct: 100 }])
    expect(tranches.length).toBeGreaterThan(1)
    expect(tranches.reduce((s, t) => s + t.sellPct, 0)).toBeCloseTo(100)
    for (const t of tranches) expect(t.impactPct).toBeLessThanOrEqual(TRANCHE_MAX_IMPACT_PCT)
  })

  it('the guard only ever moves the stop up', () => {
    expect(tightenedStop(0.0015, 0.002)).toBeCloseTo(0.0018)
    expect(tightenedStop(0.0019, 0.002)).toBe(0.0019)
  })
})
