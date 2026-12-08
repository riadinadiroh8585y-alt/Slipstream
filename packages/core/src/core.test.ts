import { describe, expect, it } from 'vitest'
import { ResultCache } from './cache.ts'
import { buildEndpoint, CoinGeckoClient, CoinGeckoError, normalizePool } from './coingecko.ts'
import { isSolanaAddress } from './solana.ts'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function client(responses: Response[], plan: 'pro' | 'demo' = 'pro') {
  const calls: { url: string; headers: Record<string, string> }[] = []
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, headers: init?.headers as Record<string, string> })
    return responses.shift() ?? json({}, 500)
  }) as unknown as typeof fetch
  const cg = new CoinGeckoClient({ apiKey: 'test-key', plan, fetchImpl, rpm: 60_000, sleep: async () => {} })
  return { cg, calls }
}

describe('CoinGeckoClient', () => {
  it('sends a burst at once, then holds the per-second and per-minute limits', async () => {
    let clock = 0
    const startedAt: number[] = []
    const fetchImpl = (async () => {
      startedAt.push(clock)
      return json({})
    }) as unknown as typeof fetch
    const cg = new CoinGeckoClient({
      apiKey: 'k', fetchImpl, rpm: 10, burst: 4,
      now: () => clock,
      sleep: async (ms) => { clock += ms },
    })
    await Promise.all(Array.from({ length: 11 }, (_, i) => cg.get(`/r${i}`, {}, 0)))
    expect(startedAt.slice(0, 4)).toEqual([0, 0, 0, 0])
    expect(startedAt[4]).toBe(1_000) // fifth waits for the 1 s burst window
    expect(startedAt[8]).toBe(2_000)
    expect(startedAt[10]).toBe(60_000) // eleventh waits for the first start to leave the minute
  })

  it('serves the last good response when a refresh is rate-limited', async () => {
    let clock = 0
    const responses = [json({ n: 1 }), json({}, 429), json({}, 429)]
    const fetchImpl = (async () => responses.shift() ?? json({}, 500)) as unknown as typeof fetch
    const cg = new CoinGeckoClient({ apiKey: 'k', fetchImpl, rpm: 1_000, now: () => clock, sleep: async (ms) => { clock += ms } })
    const first = await cg.get('/s', {}, 1_000)
    clock += 5_000
    const again = await cg.get('/s', {}, 1_000)
    expect(again.data).toEqual({ n: 1 })
    expect(again.fetchedAt).toBe(first.fetchedAt)
  })

  it('uses the pro host and header for pro keys', async () => {
    const { cg, calls } = client([json({ ok: 1 })])
    const res = await cg.get('/ping')
    expect(calls[0]!.url).toBe('https://pro-api.coingecko.com/api/v3/ping')
    expect(calls[0]!.headers['x-cg-pro-api-key']).toBe('test-key')
    expect(res.endpoint).toBe('/ping')
  })

  it('uses the public host and demo header for demo keys', async () => {
    const { cg, calls } = client([json({ ok: 1 })], 'demo')
    await cg.get('/ping')
    expect(calls[0]!.url).toBe('https://api.coingecko.com/api/v3/ping')
    expect(calls[0]!.headers['x-cg-demo-api-key']).toBe('test-key')
  })

  it('caches and shares identical requests', async () => {
    const { cg, calls } = client([json({ n: 1 })])
    const [a, b] = await Promise.all([cg.get('/x'), cg.get('/x')])
    const c = await cg.get('/x')
    expect(calls).toHaveLength(1)
    expect(a.data).toEqual({ n: 1 })
    expect(b).toBe(a)
    expect(c).toBe(a)
  })

  it('retries once on 429 then succeeds', async () => {
    const { cg, calls } = client([json({}, 429), json({ ok: true })])
    const res = await cg.get('/y', {}, 0)
    expect(calls).toHaveLength(2)
    expect(res.data).toEqual({ ok: true })
  })

  it('maps 404 to null and keeps other errors', async () => {
    const { cg } = client([json({}, 404), json({ error: 'no plan' }, 401)])
    expect(await cg.token('So11111111111111111111111111111111111111112')).toBeNull()
    const err = await cg.topHolders('So11111111111111111111111111111111111111112').catch((e) => e)
    expect(err).toBeInstanceOf(CoinGeckoError)
    expect(err.isPlanRestricted).toBe(true)
  })

  it('never puts the key in the endpoint it reports', async () => {
    const { cg } = client([json({})])
    const res = await cg.get('/onchain/x', { page: 1 })
    expect(res.endpoint).not.toContain('test-key')
  })
})

describe('helpers', () => {
  it('builds sorted endpoints without undefined params', () => {
    expect(buildEndpoint('/p', { b: 2, a: 'x y', c: undefined })).toBe('/p?a=x%20y&b=2')
  })

  it('normalizes a JSON:API pool resource', () => {
    const p = normalizePool({
      id: 'solana_Pool1',
      attributes: { name: 'XYZ / SOL', reserve_in_usd: '1234.5', base_token_price_usd: '0.01', volume_usd: { h24: '99' }, pool_created_at: '2026-12-01T00:00:00Z' },
      relationships: { base_token: { data: { id: 'solana_Mint1' } }, dex: { data: { id: 'pump-fun' } } },
    })
    expect(p).toMatchObject({ address: 'Pool1', baseTokenAddress: 'Mint1', dex: 'pump-fun', reserveUsd: 1234.5, priceUsd: 0.01, volumeUsd: { h24: 99 } })
  })

  it('validates Solana addresses', () => {
    expect(isSolanaAddress('So11111111111111111111111111111111111111112')).toBe(true)
    expect(isSolanaAddress('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')).toBe(true)
    expect(isSolanaAddress('not-an-address')).toBe(false)
    expect(isSolanaAddress('0x1234567890abcdef1234567890abcdef12345678')).toBe(false)
  })

  it('evicts the oldest cache entries', async () => {
    const cache = new ResultCache<number>(2)
    await cache.get('a', 1000, async () => 1)
    await cache.get('b', 1000, async () => 2)
    await cache.get('c', 1000, async () => 3)
    expect(cache.size).toBe(2)
  })
})
