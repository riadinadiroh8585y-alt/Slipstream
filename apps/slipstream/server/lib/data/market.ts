import { CoinGeckoError, type CoinGeckoClient, type Sourced } from '@slipstream/core'
import type { Accuracy, LiquidityMap, SourceRef, TokenHeader } from '@slipstream/shared'
import { exitScore, modelPools, type HolderInput, type Market, type ModelPool } from '@slipstream/sim'
import { notFound, unavailable } from '../errors.ts'
import { parseHolders, parseInfo, parseToken, parseTokenPools, parseTraders, parseTrades, type InfoExcerpt, type PoolRow, type TokenExcerpt, type TradeRow } from './parse.ts'

/**
 * Everything the simulator needs about one token, loaded from CoinGecko (cached by the client's
 * TTLs, so the token page's several requests share one set of calls).
 */
export interface TokenMarket {
  mint: string
  token: TokenExcerpt
  info: InfoExcerpt | null
  pools: PoolRow[]
  model: ModelPool[]
  holders: HolderInput[]
  /** Realized PnL per wallet from top_traders (who already took profit). */
  realizedByWallet: Map<string, number>
  trades: TradeRow[]
  market: Market
  accuracy: Accuracy
  ageHours: number | null
  sources: SourceRef[]
}

const TTL = { token: 30_000, pools: 30_000, holders: 60_000, traders: 120_000, trades: 30_000 }

const ref = (s: Sourced<unknown> | null): SourceRef[] => (s ? [{ endpoint: s.endpoint, fetchedAt: s.fetchedAt }] : [])

/** Endpoints the key's plan refused (401/403), skipped for a while instead of retried on every load. */
const restrictedUntil = new Map<string, number>()
const RESTRICTED_RETRY_MS = 10 * 60_000

/** Analyst-only endpoints degrade to null on lower plans instead of failing the whole page. */
async function optional<T>(kind: string, call: () => Promise<T | null>): Promise<T | null> {
  if ((restrictedUntil.get(kind) ?? 0) > Date.now()) return null
  try {
    return await call()
  } catch (err) {
    if (err instanceof CoinGeckoError && err.isPlanRestricted) {
      restrictedUntil.set(kind, Date.now() + RESTRICTED_RETRY_MS)
      return null
    }
    throw err
  }
}

export function requireCoinGecko(cg: CoinGeckoClient | null): CoinGeckoClient {
  if (!cg) throw unavailable('Live data is off: this server has no COINGECKO_API_KEY.', 'no_data_source')
  return cg
}

/**
 * One parsed snapshot per token, shared by the token page's parallel requests, the simulator and
 * the jobs (so header and queue never straddle a refresh).
 * - Younger than FRESH_MS: served as is.
 * - Younger than STALE_MS: served at once while a refresh runs in the background
 *   (stale-while-revalidate), so a recently seen token never waits on CoinGecko.
 * - Older, or never loaded: the caller waits for the refresh.
 */
const FRESH_MS = 15_000
const STALE_MS = 120_000
const MAX_SNAPSHOTS = 500

interface Snapshots {
  done: Map<string, { at: number; value: TokenMarket }>
  running: Map<string, Promise<TokenMarket>>
}
const snapshots = new WeakMap<CoinGeckoClient, Snapshots>()

export function loadMarket(cg: CoinGeckoClient, mint: string): Promise<TokenMarket> {
  let store = snapshots.get(cg)
  if (!store) snapshots.set(cg, (store = { done: new Map(), running: new Map() }))
  const { done, running } = store
  const refresh = (): Promise<TokenMarket> => {
    const pending = running.get(mint)
    if (pending) return pending
    const run = fetchMarket(cg, mint)
      .then((value) => {
        done.delete(mint)
        done.set(mint, { at: Date.now(), value })
        while (done.size > MAX_SNAPSHOTS) done.delete(done.keys().next().value!)
        return value
      })
      .finally(() => running.delete(mint))
    running.set(mint, run)
    return run
  }
  const hit = done.get(mint)
  const age = hit ? Date.now() - hit.at : Infinity
  if (hit && age < FRESH_MS) return Promise.resolve(hit.value)
  if (hit && age < STALE_MS) {
    refresh().catch(() => {}) // a failed background refresh keeps the last snapshot
    return Promise.resolve(hit.value)
  }
  return refresh()
}

async function fetchMarket(cg: CoinGeckoClient, mint: string): Promise<TokenMarket> {
  // Trades of the two deepest pools start as soon as the pool list arrives, while holders and
  // traders are still loading.
  const poolsCall = cg.getOrNull(`/onchain/networks/solana/tokens/${mint}/pools`, {}, TTL.pools)
  const tradesCall = poolsCall.then((res) => {
    const top = res ? parseTokenPools(res.data, mint).slice(0, 2) : []
    return Promise.all(top.map((p) => cg.poolTrades(p.address, undefined, TTL.trades)))
  })
  tradesCall.catch(() => {}) // awaited below; avoids an unhandled rejection if an earlier call throws first
  const [tokenRes, infoRes, poolsRes, holdersRes, tradersRes] = await Promise.all([
    cg.getOrNull(`/onchain/networks/solana/tokens/${mint}`, {}, TTL.token),
    cg.tokenInfo(mint),
    poolsCall,
    optional('top_holders', () => cg.getOrNull(`/onchain/networks/solana/tokens/${mint}/top_holders`, { holders: 40, include_pnl_details: true }, TTL.holders)),
    optional('top_traders', () => cg.getOrNull(`/onchain/networks/solana/tokens/${mint}/top_traders`, { traders: 'max', sort: 'realized_pnl_usd_desc', include_address_label: true }, TTL.traders)),
  ])
  const token = tokenRes ? parseToken(tokenRes.data) : null
  if (!token) throw notFound('CoinGecko has no Solana token with this address.')
  const info = infoRes ? parseInfo(infoRes.data) : null
  const pools = poolsRes ? parseTokenPools(poolsRes.data, mint) : []
  const model = modelPools(pools)

  // Who sold in the last hour: trades of the two deepest pools (most of the volume).
  const tradeRes = await tradesCall
  const seenTx = new Set<string>()
  const trades = tradeRes
    .flatMap((r) => (r ? parseTrades(r.data, mint) : []))
    .filter((t) => (seenTx.has(t.tx) ? false : (seenTx.add(t.tx), true)))
  const hourAgo = Date.now() - 3_600_000
  const soldLastHourUsd = new Map<string, number>()
  for (const t of trades) {
    if (t.kind !== 'sell' || Date.parse(t.at) < hourAgo) continue
    soldLastHourUsd.set(t.wallet, (soldLastHourUsd.get(t.wallet) ?? 0) + (t.volumeUsd ?? 0))
  }

  let holders = holdersRes ? parseHolders(holdersRes.data) : []
  let accuracy: Accuracy = holders.length > 0 && holders.some((h) => h.unrealizedPnlPct !== null) ? 'full' : 'reduced'
  if (holders.length === 0) holders = aggregateHolders(token, info)

  const realizedByWallet = new Map<string, number>()
  for (const t of tradersRes ? parseTraders(tradersRes.data) : []) if (t.realizedUsd !== null) realizedByWallet.set(t.wallet, t.realizedUsd)

  const created = pools.map((p) => (p.createdAt ? Date.parse(p.createdAt) : NaN)).filter(Number.isFinite)
  const ageHours = created.length ? (Date.now() - Math.min(...created)) / 3_600_000 : null

  const sources = [...ref(tokenRes), ...ref(infoRes), ...ref(poolsRes), ...ref(holdersRes), ...ref(tradersRes), ...tradeRes.flatMap(ref)]
  return {
    mint,
    token,
    info,
    pools,
    model,
    holders,
    realizedByWallet,
    trades,
    market: {
      pools: model,
      holders,
      ctx: { developer: info?.developer ?? null, poolAddresses: new Set(pools.map((p) => p.address)), soldLastHourUsd },
    },
    accuracy,
    ageHours,
    sources,
  }
}

/**
 * Fallback when top_holders is empty (tokens younger than ~12–36 h): the developer's share and the
 * rest of the top-10 as one aggregate row, without PnL. The queue is then marked "reduced".
 */
export function aggregateHolders(token: TokenExcerpt, info: InfoExcerpt | null): HolderInput[] {
  const supply = token.supply ?? 0
  const price = token.priceUsd ?? 0
  const row = (address: string, pct: number, label: string | null): HolderInput => ({
    address,
    label,
    pctSupply: pct,
    tokens: (supply * pct) / 100,
    valueUsd: ((supply * pct) / 100) * price,
    unrealizedPnlPct: null,
    buyCount: null,
    sellCount: null,
    aggregate: true,
  })
  const out: HolderInput[] = []
  const dev = info?.developerHoldingPct ?? 0
  if (info?.developer && dev > 0) out.push(row(info.developer, dev, 'developer'))
  const rest = Math.max(0, (info?.top10Pct ?? 0) - dev)
  if (rest > 0) out.push(row('top-10-holders', rest, 'top 10 holders'))
  return out
}

export function liquidityMap(m: TokenMarket): LiquidityMap {
  const total = m.pools.reduce((s, p) => s + p.reserveUsd, 0)
  const modelled = new Map(m.model.map((p) => [p.address, p]))
  return {
    mint: m.mint,
    totalReserveUsd: total,
    pools: m.pools.map((p) => {
      const mp = modelled.get(p.address)
      return {
        address: p.address,
        dex: p.dex,
        name: p.name,
        kind: mp?.kind ?? 'cpmm',
        reserveUsd: p.reserveUsd,
        share: total > 0 ? p.reserveUsd / total : 0,
        priceUsd: p.tokenPriceUsd,
        baseReserve: mp?.base ?? 0,
        quoteReserveUsd: mp?.quote ?? 0,
        feePct: mp?.feePct ?? 0,
        approx: mp ? mp.approx : true,
        modelled: Boolean(mp),
        createdAt: p.createdAt ?? null,
      }
    }),
    sources: m.sources.filter((s) => s.endpoint.includes('/pools')),
  }
}

export function tokenHeader(m: TokenMarket): TokenHeader {
  const main = m.pools[0]
  const total = m.pools.reduce((s, p) => s + p.reserveUsd, 0)
  return {
    mint: m.mint,
    symbol: m.token.symbol,
    name: m.token.name,
    image: m.token.image,
    priceUsd: m.token.priceUsd ?? main?.tokenPriceUsd ?? null,
    fdvUsd: m.token.fdvUsd,
    marketCapUsd: m.token.marketCapUsd,
    liquidityUsd: total,
    volume24hUsd: m.token.volume24hUsd,
    priceChange24hPct: main?.priceChange24hPct ?? null,
    ageHours: m.ageHours,
    gtScore: m.info?.gtScore ?? null,
    devHoldingPct: m.info?.developerHoldingPct ?? null,
    top10Pct: m.info?.top10Pct ?? null,
    holders: m.info?.holders ?? null,
    mintAuthority: m.info?.mintAuthority ?? null,
    freezeAuthority: m.info?.freezeAuthority ?? null,
    mainPool: main?.address ?? null,
    exitScore: m.model.length ? exitScore(m.market, total, m.info?.developerHoldingPct ?? null) : null,
    accuracy: m.accuracy,
    sources: m.sources,
  }
}
