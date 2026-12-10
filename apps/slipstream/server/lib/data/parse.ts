import { num, stripNetwork } from '@slipstream/core'
import type { PoolInput, HolderInput } from '@slipstream/sim'

/**
 * Parsers for CoinGecko onchain responses: they keep only the fields Slipstream uses.
 * Field names verified with `npm run probe` (see docs/DATA-NOTES.md).
 * Parts adapted from Who Got Paid (apps/api/src/pipeline/parse.ts, measure.ts).
 */

export interface TokenExcerpt {
  mint: string
  name: string
  symbol: string
  decimals: number | null
  image: string | null
  priceUsd: number | null
  fdvUsd: number | null
  marketCapUsd: number | null
  totalReserveUsd: number | null
  volume24hUsd: number | null
  supply: number | null
}

/** `/onchain/networks/solana/tokens/{mint}` */
export function parseToken(body: any): TokenExcerpt | null {
  const a = body?.data?.attributes
  if (!a?.address) return null
  const image = typeof a.image_url === 'string' && a.image_url.startsWith('https://') ? a.image_url : null
  return {
    mint: a.address,
    name: a.name ?? '',
    symbol: a.symbol ?? '',
    decimals: num(a.decimals),
    image,
    priceUsd: num(a.price_usd),
    fdvUsd: num(a.fdv_usd),
    marketCapUsd: num(a.market_cap_usd),
    totalReserveUsd: num(a.total_reserve_in_usd),
    volume24hUsd: num(a.volume_usd?.h24),
    supply: num(a.normalized_total_supply),
  }
}

export interface InfoExcerpt {
  developer: string | null
  developerHoldingPct: number | null
  gtScore: number | null
  holders: number | null
  top10Pct: number | null
  mintAuthority: boolean | null
  freezeAuthority: boolean | null
}

const authority = (v: unknown): boolean | null => (v === null || v === undefined ? null : v !== 'no' && v !== '' && v !== false)

/** `/onchain/networks/solana/tokens/{mint}/info` */
export function parseInfo(body: any): InfoExcerpt {
  const a = body?.data?.attributes ?? {}
  return {
    developer: typeof a.developer_address === 'string' && a.developer_address ? a.developer_address : null,
    developerHoldingPct: num(a.developer_holding_percentage),
    gtScore: num(a.gt_score),
    holders: num(a.holders?.count),
    top10Pct: num(a.holders?.distribution_percentage?.top_10),
    mintAuthority: authority(a.mint_authority),
    freezeAuthority: authority(a.freeze_authority),
  }
}

export interface PoolRow extends PoolInput {
  /** Our token is the pool's base token (false = it is the quote side). */
  tokenIsBase: boolean
  priceChange24hPct: number | null
  volume24hUsd: number | null
}

/**
 * `/onchain/networks/solana/tokens/{mint}/pools`. Our token can be either side of a pool, so its
 * USD price is read from the matching side.
 */
export function parseTokenPools(body: any, mint: string): PoolRow[] {
  const rows: PoolRow[] = []
  for (const r of body?.data ?? []) {
    const a = r?.attributes ?? {}
    const address = a.address ?? stripNetwork(r?.id)
    const baseId = stripNetwork(r?.relationships?.base_token?.data?.id)
    const quoteId = stripNetwork(r?.relationships?.quote_token?.data?.id)
    if (!address || (baseId !== mint && quoteId !== mint)) continue
    const tokenIsBase = baseId === mint
    const price = num(tokenIsBase ? a.base_token_price_usd : a.quote_token_price_usd)
    const reserve = num(a.reserve_in_usd)
    if (price === null || reserve === null) continue
    const change = num(a.price_change_percentage?.h24)
    rows.push({
      address,
      dex: r?.relationships?.dex?.data?.id ?? 'unknown',
      name: a.name ?? '',
      reserveUsd: reserve,
      tokenPriceUsd: price,
      feePct: num(a.pool_fee_percentage),
      createdAt: a.pool_created_at ?? null,
      tokenIsBase,
      // A pool's price change is of its base token; only meaningful for us when we are the base.
      priceChange24hPct: tokenIsBase ? change : null,
      volume24hUsd: num(a.volume_usd?.h24),
    })
  }
  return rows.sort((x, y) => y.reserveUsd - x.reserveUsd)
}

/** `/onchain/networks/solana/tokens/{mint}/top_holders?include_pnl_details=true` */
export function parseHolders(body: any): HolderInput[] {
  return (body?.data?.attributes?.holders ?? [])
    .filter((h: any) => h?.address)
    .map((h: any) => ({
      address: h.address,
      label: typeof h.label === 'string' && h.label ? h.label : null,
      pctSupply: num(h.percentage) ?? 0,
      tokens: num(h.amount) ?? 0,
      valueUsd: num(h.value) ?? 0,
      unrealizedPnlPct: num(h.unrealized_pnl_percentage),
      buyCount: num(h.total_buy_count),
      sellCount: num(h.total_sell_count),
    }))
}

export interface TraderExcerpt {
  wallet: string
  realizedUsd: number | null
  name: string | null
}

/** `/onchain/networks/solana/tokens/{mint}/top_traders` */
export function parseTraders(body: any): TraderExcerpt[] {
  return (body?.data?.attributes?.traders ?? [])
    .filter((t: any) => t?.address)
    .map((t: any) => ({ wallet: t.address, realizedUsd: num(t.realized_pnl_usd), name: t.name ?? t.label ?? null }))
}

export interface TradeRow {
  tx: string
  wallet: string
  kind: 'buy' | 'sell'
  /** Tokens of ours moved by the trade. */
  tokenAmount: number | null
  volumeUsd: number | null
  /** USD execution price of our token. */
  priceUsd: number | null
  at: string
  blockNumber: number | null
}

/** `/onchain/networks/solana/pools/{pool}/trades`; skips trades CoinGecko flags as anomalous. */
export function parseTrades(body: any, mint: string): TradeRow[] {
  const rows: TradeRow[] = []
  for (const t of body?.data ?? []) {
    const a = t?.attributes ?? {}
    if (a.is_anomalous || !a.tx_hash || !a.tx_from_address) continue
    const weReceive = a.to_token_address === mint
    const weSend = a.from_token_address === mint
    if (!weReceive && !weSend) continue
    rows.push({
      tx: a.tx_hash,
      wallet: a.tx_from_address,
      kind: weSend ? 'sell' : 'buy',
      tokenAmount: num(weSend ? a.from_token_amount : a.to_token_amount),
      volumeUsd: num(a.volume_in_usd),
      priceUsd: num(weSend ? a.price_from_in_usd : a.price_to_in_usd),
      at: new Date(a.block_timestamp).toISOString(),
      blockNumber: num(a.block_number),
    })
  }
  return rows.sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : (x.blockNumber ?? 0) - (y.blockNumber ?? 0)))
}

/** `/onchain/networks/solana/pools/{pool}/ohlcv/...`: [unixSeconds, close] oldest first. */
export function parseCloses(body: any): [number, number][] {
  const list: unknown[] = body?.data?.attributes?.ohlcv_list ?? []
  return list
    .filter((c): c is number[] => Array.isArray(c) && c.length >= 5)
    .map((c) => [Number(c[0]), Number(c[4])] as [number, number])
    .filter(([t, c]) => Number.isFinite(t) && Number.isFinite(c))
    .sort((x, y) => x[0] - y[0])
}

/** `/onchain/networks/solana/trending_pools?include=base_token` */
export function parseTrendingPools(body: any): { pool: string; mint: string; symbol: string; name: string; dex: string; priceUsd: number | null; reserveUsd: number | null; volume24hUsd: number | null; priceChange24hPct: number | null }[] {
  const tokens = new Map<string, any>()
  for (const inc of body?.included ?? []) if (inc?.type === 'token') tokens.set(inc.id, inc.attributes)
  const out = []
  for (const r of body?.data ?? []) {
    const a = r?.attributes ?? {}
    const baseId: string | undefined = r?.relationships?.base_token?.data?.id
    const mint = stripNetwork(baseId)
    if (!mint || !a.address) continue
    const t = baseId ? tokens.get(baseId) : undefined
    out.push({
      pool: a.address,
      mint,
      symbol: t?.symbol ?? String(a.name ?? '').split(' / ')[0] ?? '',
      name: t?.name ?? '',
      dex: r?.relationships?.dex?.data?.id ?? 'unknown',
      priceUsd: num(a.base_token_price_usd),
      reserveUsd: num(a.reserve_in_usd),
      volume24hUsd: num(a.volume_usd?.h24),
      priceChange24hPct: num(a.price_change_percentage?.h24),
    })
  }
  return out
}
