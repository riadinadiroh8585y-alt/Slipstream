/**
 * CoinGecko API client focused on Solana onchain (GeckoTerminal) data.
 *
 * - Works with a Pro/Analyst key (pro-api host, `x-cg-pro-api-key`) or a Demo key
 *   (public host, `x-cg-demo-api-key`), selected by `plan`.
 * - Paces requests under the plan's per-minute limit and retries once on 429/5xx.
 * - Caches GET responses (TTL) and shares identical in-flight requests.
 * - Wraps every response in `Sourced<T>` so derived numbers can cite their endpoint and time.
 */
import { ResultCache } from './cache.ts'

export const PRO_BASE_URL = 'https://pro-api.coingecko.com/api/v3'
export const DEMO_BASE_URL = 'https://api.coingecko.com/api/v3'

export type CoinGeckoPlan = 'pro' | 'demo'

export interface Sourced<T> {
  /** Path + query that produced this data (no host, no key). */
  endpoint: string
  /** ISO timestamp of the fetch (or of the cached fetch). */
  fetchedAt: string
  data: T
}

export class CoinGeckoError extends Error {
  constructor(
    readonly status: number,
    readonly endpoint: string,
    body: string,
  ) {
    super(`CoinGecko ${status} on ${endpoint}: ${body.slice(0, 200)}`)
    this.name = 'CoinGeckoError'
  }

  /** Analyst-only endpoints answer 401/403 on lower plans. */
  get isPlanRestricted(): boolean {
    return this.status === 401 || this.status === 403
  }
}

export interface CoinGeckoClientOptions {
  apiKey: string
  plan?: CoinGeckoPlan
  baseUrl?: string
  /** Requests per minute this process may use (stay under the plan limit; the key is shared). */
  rpm?: number
  /** Most requests started within one second (default 8). */
  burst?: number
  /** Default cache TTL in ms for GET responses. */
  defaultTtlMs?: number
  fetchImpl?: typeof fetch
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  /** Called once per real HTTP request (not for cache hits): lets the app count usage. */
  onRequest?: (endpoint: string, status: number) => void
}

export type Query = Record<string, string | number | boolean | undefined>

const NETWORK = 'solana'

export class CoinGeckoClient {
  readonly plan: CoinGeckoPlan
  private readonly baseUrl: string
  private readonly rpm: number
  private readonly burst: number
  private readonly defaultTtlMs: number
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly cache: ResultCache<Sourced<unknown>>
  private queue: Promise<void> = Promise.resolve()
  /** Start times of the requests sent in the last minute (sliding window). */
  private starts: number[] = []

  constructor(private readonly opts: CoinGeckoClientOptions) {
    if (!opts.apiKey) throw new Error('COINGECKO_API_KEY is required')
    this.plan = opts.plan ?? 'pro'
    this.baseUrl = (opts.baseUrl ?? (this.plan === 'pro' ? PRO_BASE_URL : DEMO_BASE_URL)).replace(/\/$/, '')
    this.rpm = Math.max(1, opts.rpm ?? (this.plan === 'pro' ? 300 : 25))
    this.burst = Math.max(1, Math.min(opts.burst ?? 8, this.rpm))
    this.defaultTtlMs = opts.defaultTtlMs ?? 30_000
    this.fetchImpl = opts.fetchImpl ?? fetch
    this.now = opts.now ?? Date.now
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    // A failed refresh (rate limit, 5xx, network) serves the last good response for up to 10 min;
    // its fetchedAt stays the original time, so the UI shows how old it is.
    this.cache = new ResultCache<Sourced<unknown>>(2_000, this.now, {
      maxStaleMs: 10 * 60_000,
      staleOnError: (err) => !(err instanceof CoinGeckoError) || err.status === 429 || err.status >= 500,
    })
  }

  /** GET returning the parsed JSON body. Throws CoinGeckoError on non-2xx. */
  get<T = unknown>(path: string, query: Query = {}, ttlMs = this.defaultTtlMs): Promise<Sourced<T>> {
    const endpoint = buildEndpoint(path, query)
    return this.cache.get(endpoint, ttlMs, () => this.request(endpoint)) as Promise<Sourced<T>>
  }

  /** Same as get() but resolves to null when the resource does not exist (404). */
  async getOrNull<T = unknown>(path: string, query: Query = {}, ttlMs?: number): Promise<Sourced<T> | null> {
    try {
      return await this.get<T>(path, query, ttlMs)
    } catch (err) {
      if (err instanceof CoinGeckoError && err.status === 404) return null
      throw err
    }
  }

  private async request(endpoint: string, attempt = 0): Promise<Sourced<unknown>> {
    await this.throttle()
    const header = this.plan === 'pro' ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key'
    const res = await this.fetchImpl(this.baseUrl + endpoint, {
      headers: { accept: 'application/json', [header]: this.opts.apiKey },
    })
    this.opts.onRequest?.(endpoint, res.status)
    if ((res.status === 429 || res.status >= 500) && attempt === 0) {
      const retryAfter = Number(res.headers.get('retry-after'))
      await this.sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 60) * 1000 : 2_000)
      return this.request(endpoint, 1)
    }
    if (!res.ok) throw new CoinGeckoError(res.status, endpoint, await res.text())
    return { endpoint, fetchedAt: new Date(this.now()).toISOString(), data: await res.json() }
  }

  /**
   * Sliding-window limiter: at most `rpm` request starts in any 60 s and `burst` in any 1 s.
   * A page that needs a handful of calls sends them at once instead of one every 60000/rpm ms.
   */
  private throttle(): Promise<void> {
    const next = this.queue.then(async () => {
      for (;;) {
        const now = this.now()
        this.starts = this.starts.filter((t) => now - t < 60_000)
        const lastSecond = this.starts.filter((t) => now - t < 1_000)
        let wait = 0
        if (this.starts.length >= this.rpm) wait = this.starts[this.starts.length - this.rpm]! + 60_000 - now
        if (lastSecond.length >= this.burst) wait = Math.max(wait, lastSecond[lastSecond.length - this.burst]! + 1_000 - now)
        if (wait <= 0) break
        await this.sleep(wait)
      }
      this.starts.push(this.now())
    })
    this.queue = next.catch(() => undefined)
    return next
  }

  // ---- Account ----

  /** Plan, rate limit and monthly credit usage (Pro keys only). */
  key() {
    return this.get('/key', {}, 0)
  }

  // ---- Discovery ----

  newPools(page = 1) {
    return this.get(`/onchain/networks/${NETWORK}/new_pools`, { page, include: 'base_token,dex' }, 0)
  }

  trendingPools() {
    return this.get(`/onchain/networks/${NETWORK}/trending_pools`, { include: 'base_token' })
  }

  /** Analyst plan. Pass megafilter query params as documented (networks is fixed to solana). */
  megafilter(params: Query) {
    return this.get(`/onchain/pools/megafilter`, { ...params, networks: NETWORK }, 0)
  }

  // ---- Tokens ----

  tokenPrices(addresses: string[]) {
    return this.get(`/onchain/simple/networks/${NETWORK}/token_price/${addresses.join(',')}`, {
      include_market_cap: true,
      include_24hr_vol: true,
      include_24hr_price_change: true,
      include_total_reserve_in_usd: true,
    })
  }

  token(address: string) {
    return this.getOrNull(`/onchain/networks/${NETWORK}/tokens/${address}`, { include: 'top_pools' })
  }

  /** gt_score, mint/freeze authority, holders distribution, developer holding, launchpad details. */
  tokenInfo(address: string) {
    return this.getOrNull(`/onchain/networks/${NETWORK}/tokens/${address}/info`, {}, 5 * 60_000)
  }

  /** Analyst plan. Solana returns at most 40 holders. */
  topHolders(address: string) {
    return this.getOrNull(`/onchain/networks/${NETWORK}/tokens/${address}/top_holders`, {
      holders: 40,
      include_pnl_details: true,
    })
  }

  /** Analyst plan. */
  holdersChart(address: string, days: '7' | '30' | 'max' = '7') {
    return this.getOrNull(`/onchain/networks/${NETWORK}/tokens/${address}/holders_chart`, { days }, 5 * 60_000)
  }

  /** Analyst plan. Up to 50 traders ('max'). Only tokens created after 2023-09-01. */
  topTraders(address: string, sort = 'realized_pnl_usd_desc') {
    return this.getOrNull(`/onchain/networks/${NETWORK}/tokens/${address}/top_traders`, {
      traders: 'max',
      sort,
      include_address_label: true,
    })
  }

  tokenPools(address: string) {
    return this.getOrNull(`/onchain/networks/${NETWORK}/tokens/${address}/pools`)
  }

  // ---- Pools ----

  pool(poolAddress: string) {
    return this.getOrNull(`/onchain/networks/${NETWORK}/pools/${poolAddress}`, { include: 'base_token,quote_token,dex' })
  }

  /** Up to 30 pools per call. */
  poolsMulti(poolAddresses: string[]) {
    if (poolAddresses.length > 30) throw new Error('poolsMulti accepts at most 30 addresses')
    return this.get(`/onchain/networks/${NETWORK}/pools/multi/${poolAddresses.join(',')}`, { include: 'base_token' }, 0)
  }

  /** Candles newest first: [unixSeconds, open, high, low, close, volume]. `beforeTimestamp` in unix seconds. */
  poolOhlcv(
    poolAddress: string,
    timeframe: 'minute' | 'hour' | 'day' = 'hour',
    opts: { aggregate?: number; limit?: number; beforeTimestamp?: number } = {},
  ) {
    return this.getOrNull(`/onchain/networks/${NETWORK}/pools/${poolAddress}/ohlcv/${timeframe}`, {
      aggregate: opts.aggregate ?? 1,
      limit: opts.limit ?? 168,
      before_timestamp: opts.beforeTimestamp,
      currency: 'usd',
      token: 'base',
    })
  }

  /** Latest trades (last 24h, at most 300) of one pool. */
  poolTrades(poolAddress: string, minVolumeUsd?: number, ttlMs = 0) {
    return this.getOrNull(
      `/onchain/networks/${NETWORK}/pools/${poolAddress}/trades`,
      { trade_volume_in_usd_greater_than: minVolumeUsd },
      ttlMs,
    )
  }

  // ---- Coins ----

  /** Prices of CoinGecko coin ids (e.g. "solana") in the given currencies. */
  simplePrice(ids: string[], vsCurrencies = ['usd']) {
    return this.get('/simple/price', { ids: ids.join(','), vs_currencies: vsCurrencies.join(',') }, 60_000)
  }
}

export function buildEndpoint(path: string, query: Query): string {
  const qs = Object.entries(query)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&')
  return qs ? `${path}?${qs}` : path
}

// ---- Normalizers for JSON:API pool responses (field names per CoinGecko onchain docs) ----

export interface PoolSnapshot {
  address: string
  name: string
  dex?: string
  baseTokenAddress?: string
  priceUsd: number | null
  reserveUsd: number | null
  fdvUsd: number | null
  marketCapUsd: number | null
  volumeUsd: { m5?: number; h1?: number; h6?: number; h24?: number }
  priceChangePct: { m5?: number; h1?: number; h6?: number; h24?: number }
  createdAt?: string
}

export const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

const numMap = (o: unknown) => {
  const out: Record<string, number> = {}
  if (o && typeof o === 'object') {
    for (const [k, v] of Object.entries(o)) {
      const n = num(v)
      if (n !== null) out[k] = n
    }
  }
  return out
}

/** Strips the `<network>_` prefix GeckoTerminal puts on resource ids. */
export const stripNetwork = (id: string | undefined) => id?.replace(/^[a-z0-9-]+_/, '')

/** Converts one JSON:API pool resource ({id, attributes, relationships}) to a compact snapshot. */
export function normalizePool(resource: any): PoolSnapshot {
  const a = resource?.attributes ?? {}
  return {
    address: a.address ?? stripNetwork(String(resource?.id ?? '')) ?? '',
    name: a.name ?? '',
    dex: resource?.relationships?.dex?.data?.id,
    baseTokenAddress: stripNetwork(resource?.relationships?.base_token?.data?.id),
    priceUsd: num(a.base_token_price_usd),
    reserveUsd: num(a.reserve_in_usd),
    fdvUsd: num(a.fdv_usd),
    marketCapUsd: num(a.market_cap_usd),
    volumeUsd: numMap(a.volume_usd),
    priceChangePct: numMap(a.price_change_percentage),
    createdAt: a.pool_created_at,
  }
}

/** Extracts gt_score (0–100) from a token info response, or null if absent. */
export function extractGtScore(tokenInfoBody: any): number | null {
  return num(tokenInfoBody?.data?.attributes?.gt_score)
}
