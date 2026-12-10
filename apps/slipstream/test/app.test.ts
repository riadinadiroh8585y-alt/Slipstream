import { ed25519 } from '@noble/curves/ed25519'
import bs58 from 'bs58'
import { describe, expect, it } from 'vitest'
import type { ExitQueue, LiquidityMap, Plan, PlanDraft, Portfolio, SessionDto, SimResult, TokenHeader } from '@slipstream/shared'
import type { Deps } from '../server/lib/deps.ts'
import { guardJob } from '../server/lib/jobs/guard.ts'
import { paperFillsJob } from '../server/lib/jobs/paperFills.ts'
import { testServer } from './server.ts'
import { addr, DEV, fakeCoinGecko, marketRoutes, MINT, POOL_A, PRICE, testDeps, tokenBody, WHALE } from './helpers.ts'

const ORIGIN = 'http://localhost:5174'

/** A browser-like client: keeps the session cookie and echoes the CSRF token. */
function client(deps: Deps) {
  const handle = testServer(deps)
  let cookie = ''
  let csrf = ''
  async function call<T>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
    const res = await handle(new Request(`http://localhost/api/v1${path}`, {
      method,
      headers: { origin: ORIGIN, cookie, 'x-csrf-token': csrf, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }))
    const set = res.headers.get('set-cookie')
    if (set) cookie = set.split(';')[0]!
    const json = (await res.json()) as T
    if (json && typeof json === 'object' && 'csrf' in json) csrf = (json as unknown as SessionDto).csrf
    return { status: res.status, body: json }
  }
  return {
    get: <T>(path: string) => call<T>('GET', path),
    post: <T>(path: string, body?: unknown) => call<T>('POST', path, body ?? {}),
  }
}

async function signIn(c: ReturnType<typeof client>) {
  const secret = ed25519.utils.randomPrivateKey()
  const address = bs58.encode(ed25519.getPublicKey(secret))
  await c.get('/session')
  const ch = await c.post<{ challenge_id: string; message: string }>('/auth/challenge', { address })
  expect(ch.status).toBe(200)
  expect(ch.body.message).toContain('Sign in to Slipstream')
  const signature = Buffer.from(ed25519.sign(new TextEncoder().encode(ch.body.message), secret)).toString('base64')
  const login = await c.post<SessionDto>('/auth/login', { challenge_id: ch.body.challenge_id, signature })
  expect(login.status).toBe(200)
  expect(login.body.wallet).toBe(address)
  return address
}

describe('meta', () => {
  it('health, config and methodology answer without a key', async () => {
    const c = client(await testDeps(null))
    expect((await c.get<{ ok: boolean }>('/health')).body.ok).toBe(true)
    expect((await c.get<{ liveTradingEnabled: boolean }>('/config')).body.liveTradingEnabled).toBe(false)
    const m = await c.get<{ weightsVersion: string; assumptions: string[] }>('/methodology')
    expect(m.body.weightsVersion).toMatch(/^v1/)
    expect(m.body.assumptions.length).toBeGreaterThan(5)
  })

  it('live data routes explain a missing key with 503', async () => {
    const c = client(await testDeps(null))
    const res = await c.get<{ code: string }>(`/tokens/${MINT}`)
    expect(res.status).toBe(503)
    expect(res.body.code).toBe('no_data_source')
  })

  it('rejects an invalid address', async () => {
    const { client: cg } = fakeCoinGecko(marketRoutes())
    const c = client(await testDeps(cg))
    expect((await c.get(`/tokens/not-an-address`)).status).toBe(400)
  })
})

describe('address lookup', () => {
  it('maps a pool address (GeckoTerminal/DexScreener links) to its token; a mint maps to itself', async () => {
    const routes = marketRoutes().filter(([re]) => !re.source.includes('tokens\\/[^/?]+'))
    routes.push([new RegExp(`/networks/solana/tokens/${MINT}(\\?|$)`), () => tokenBody])
    // wSOL is the base here, so the token is the quote side
    const poolBody = { data: { relationships: { base_token: { data: { id: 'solana_So11111111111111111111111111111111111111112' } }, quote_token: { data: { id: `solana_${MINT}` } } } } }
    routes.push([new RegExp(`/networks/solana/pools/${POOL_A}(\\?|$)`), () => poolBody])
    routes.push([/\/onchain\/search\/pools/, () => ({ data: [{ attributes: { address: POOL_A }, ...poolBody.data }] })])
    const { client: cg } = fakeCoinGecko(routes)
    const c = client(await testDeps(cg))

    expect((await c.get<{ mint: string; kind: string }>(`/resolve/${POOL_A}`)).body).toEqual({ mint: MINT, kind: 'pool' })
    expect((await c.get<{ mint: string; kind: string }>(`/resolve/${MINT}`)).body).toEqual({ mint: MINT, kind: 'token' })
    expect((await c.get(`/resolve/${addr(42)}`)).status).toBe(404)
    // DexScreener links lower-case the pool address: found through the case-insensitive pool search
    expect((await c.get<{ mint: string }>(`/resolve/${POOL_A.toLowerCase()}`)).body.mint).toBe(MINT)
    expect((await c.get(`/resolve/not-an-address`)).status).toBe(400)
  })
})

describe('token analysis', () => {
  it('header, liquidity map, queue and simulation from CoinGecko data', async () => {
    const { client: cg } = fakeCoinGecko(marketRoutes())
    const c = client(await testDeps(cg))

    const header = (await c.get<TokenHeader>(`/tokens/${MINT}`)).body
    expect(header.symbol).toBe('TEST')
    expect(header.liquidityUsd).toBe(360_000)
    expect(header.accuracy).toBe('full')
    expect(header.exitScore).toBeGreaterThanOrEqual(0)
    expect(header.mintAuthority).toBe(false)
    expect(header.sources.some((s) => s.endpoint.includes('/top_holders'))).toBe(true)

    const map = (await c.get<LiquidityMap>(`/tokens/${MINT}/liquidity`)).body
    expect(map.pools.map((p) => p.kind)).toEqual(['cpmm', 'concentrated'])
    expect(map.pools[1]!.approx).toBe(true)

    const queue = (await c.get<ExitQueue>(`/tokens/${MINT}/queue`)).body
    expect(queue.excluded.map((e) => e.address)).toEqual([POOL_A])
    expect(queue.holders[0]!.address).toBe(DEV)
    const whale = queue.holders.find((h) => h.address === WHALE)!
    expect(whale.reasons.join(' ')).toContain('sold $5,000 in the last hour')
    expect(whale.reasons.join(' ')).toContain('already took $25,000 profit')

    const sim = await c.post<SimResult>('/simulate', { mint: MINT, sizeUsd: 500, stopPct: 20, scenario: 'insiders', maxLossPct: 30 })
    expect(sim.status).toBe(200)
    expect(sim.body.realistic.lossPct).toBeGreaterThanOrEqual(sim.body.naive.lossPct)
    expect(sim.body.realistic.sellersAhead).toBe(2)
    expect(sim.body.curve.length).toBeGreaterThan(5)
    expect(sim.body.byScenario.map((s) => s.scenario)).toEqual(['calm', 'insiders', 'panic'])
    expect(sim.body.jupiterCheck).toBeNull()
  })

  it('simulation input is validated', async () => {
    const { client: cg } = fakeCoinGecko(marketRoutes())
    const c = client(await testDeps(cg))
    await c.get('/session')
    expect((await c.post('/simulate', { mint: MINT, sizeUsd: 1, stopPct: 20, scenario: 'insiders', maxLossPct: 30 })).status).toBe(400)
  })
})

describe('auth', () => {
  it('state changes need an allowed origin and the CSRF token', async () => {
    const deps = await testDeps(null)
    const handle = testServer(deps)
    const res = await handle(new Request('http://localhost/api/v1/auth/challenge', { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{}' }))
    expect(res.status).toBe(403)
  })

  it('signs in with a Solana wallet signature, and plans need it', async () => {
    const { client: cg } = fakeCoinGecko(marketRoutes())
    const c = client(await testDeps(cg))
    await c.get('/session')
    expect((await c.post('/plans', { mint: MINT, sizeUsd: 500, maxLossPct: 30, tp: [], mode: 'paper' })).status).toBe(401)
    await signIn(c)
  })

  it('a challenge can be used only once', async () => {
    const c = client(await testDeps(null))
    const secret = ed25519.utils.randomPrivateKey()
    const address = bs58.encode(ed25519.getPublicKey(secret))
    await c.get('/session')
    const ch = await c.post<{ challenge_id: string; message: string }>('/auth/challenge', { address })
    const signature = Buffer.from(ed25519.sign(new TextEncoder().encode(ch.body.message), secret)).toString('base64')
    expect((await c.post('/auth/login', { challenge_id: ch.body.challenge_id, signature })).status).toBe(200)
    expect((await c.post('/auth/login', { challenge_id: ch.body.challenge_id, signature })).status).toBe(401)
  })
})

describe('paper trading', () => {
  it('plan → activate → portfolio → stop fills at the realistic price', async () => {
    let price = PRICE
    const routes = marketRoutes()
    routes.unshift([/\/simple\/networks\/solana\/token_price/, () => ({ data: { attributes: { token_prices: { [MINT]: String(price) } } } })])
    const { client: cg } = fakeCoinGecko(routes)
    const deps = await testDeps(cg)
    const c = client(deps)
    await signIn(c)

    const draft = await c.post<PlanDraft>('/plans', { mint: MINT, sizeUsd: 500, maxLossPct: 30, tp: [{ multiple: 2, sellPct: 50 }], mode: 'paper' })
    expect(draft.status).toBe(201)
    expect(draft.body.plan.status).toBe('draft')
    expect(draft.body.slTriggerPct).toBeLessThanOrEqual(30)
    expect(draft.body.plan.orders.map((o) => o.kind)).toEqual(expect.arrayContaining(['entry', 'sl', 'tp']))

    const active = await c.post<{ plan: Plan; toSign: null }>(`/plans/${draft.body.plan.id}/activate`)
    expect(active.status).toBe(200)
    expect(active.body.plan.status).toBe('active')
    expect(active.body.toSign).toBeNull()
    const sl = active.body.plan.slTriggerPriceUsd!

    const pf = (await c.get<Portfolio>('/paper/portfolio')).body
    expect(pf.cashUsd).toBe(9_500)
    expect(pf.positions).toHaveLength(1)

    // Price falls through the stop: the job sells at the realistic fill and closes the plan.
    price = sl * 0.95
    await paperFillsJob.run(deps)
    const closed = (await c.get<Plan>(`/plans/${draft.body.plan.id}`)).body
    expect(closed.status).toBe('closed')
    const slOrder = closed.orders.find((o) => o.kind === 'sl')!
    expect(slOrder.status).toBe('filled')
    expect(slOrder.filledPriceUsd!).toBeLessThan(sl)
  })

  it('live plans are refused when live trading is off', async () => {
    const { client: cg } = fakeCoinGecko(marketRoutes())
    const c = client(await testDeps(cg))
    await signIn(c)
    const res = await c.post<{ code: string }>('/plans', { mint: MINT, sizeUsd: 10, maxLossPct: 30, tp: [], mode: 'live' })
    expect(res.status).toBe(403)
    expect(res.body.code).toBe('live_disabled')
  })

  it('plan sizes have a per-mode minimum: $10 paper, $1 live', async () => {
    const { client: cg } = fakeCoinGecko(marketRoutes())
    const c = client(await testDeps(cg))
    await signIn(c)
    const paper = await c.post<{ code: string }>('/plans', { mint: MINT, sizeUsd: 5, maxLossPct: 30, tp: [], mode: 'paper' })
    expect(paper.status).toBe(400)
    expect(paper.body.code).toBe('size_min')
    // $1 passes validation; this server has live trading off, so it stops there
    const live = await c.post<{ code: string }>('/plans', { mint: MINT, sizeUsd: 1, maxLossPct: 30, tp: [], mode: 'live' })
    expect(live.status).toBe(403)
    expect(live.body.code).toBe('live_disabled')
    const tooSmall = await c.post<{ code: string }>('/plans', { mint: MINT, sizeUsd: 0.5, maxLossPct: 30, tp: [], mode: 'live' })
    expect(tooSmall.status).toBe(400)
  })

  it('the guard tightens a paper stop when a profitable insider sells', async () => {
    const { client: cg } = fakeCoinGecko(marketRoutes())
    const deps = await testDeps(cg, { GUARD_MIN_SELL_USD: '1000' })
    const c = client(deps)
    await signIn(c)
    const draft = await c.post<PlanDraft>('/plans', { mint: MINT, sizeUsd: 200, maxLossPct: 90, tp: [], mode: 'paper' })
    const active = await c.post<{ plan: Plan }>(`/plans/${draft.body.plan.id}/activate`)
    const before = active.body.plan.slTriggerPriceUsd!
    // The fixture trade (WHALE, +600%, $5,000 sell) must be newer than activation.
    const { db, t } = deps.database
    await db.update(t.plans).set({ activatedAt: '2000-01-01T00:00:00.000Z' })
    const stats = await guardJob.run(deps)
    expect(stats.alerts).toBe(1)
    const after = (await c.get<Plan>(`/plans/${draft.body.plan.id}`)).body
    expect(after.events).toHaveLength(1)
    expect(after.events[0]!.wallet).toBe(WHALE)
    expect(after.slTriggerPriceUsd!).toBeGreaterThan(before)
    // Idempotent: the same trade never alerts twice.
    expect((await guardJob.run(deps)).alerts).toBe(0)
  })
})
