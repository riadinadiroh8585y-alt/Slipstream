import bs58 from 'bs58'
import { CoinGeckoClient } from '@slipstream/core'
import { createDatabase } from '../server/lib/db/index.ts'
import { buildDeps, type Deps } from '../server/lib/deps.ts'
import { loadEnv } from '../server/lib/env.ts'
import type { JupiterClient } from '../server/lib/jupiter.ts'

/** Routes fake CoinGecko responses by URL pattern; records every requested URL. Adapted from Who Got Paid. */
export function fakeCoinGecko(routes: [RegExp, (url: string) => unknown][]) {
  const calls: string[] = []
  const fetchImpl = (async (url: string) => {
    calls.push(url)
    const route = routes.find(([re]) => re.test(url))
    if (!route) return new Response('{}', { status: 404 })
    return new Response(JSON.stringify(route[1](url)), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof fetch
  const client = new CoinGeckoClient({ apiKey: 'test', fetchImpl, rpm: 60_000, sleep: async () => {} })
  return { client, calls }
}

export async function testDeps(coingecko: CoinGeckoClient | null, env: Record<string, string> = {}, jupiter: JupiterClient | null = null): Promise<Deps> {
  const database = createDatabase(':memory:')
  await database.migrate()
  const cfg = loadEnv({ APP_ENV: 'test', DATABASE_URL: ':memory:', JOBS_ENABLED: 'false', ...env })
  return buildDeps(cfg, database, { coingecko, jupiter })
}

// ---- Synthetic CoinGecko responses (shapes from `npm run probe`, values invented) ----

/** A valid Solana address made of one repeated byte. */
export const addr = (n: number) => bs58.encode(new Uint8Array(32).fill(n))
export const MINT = addr(7)
export const DEV = addr(8)
export const WHALE = addr(9)
export const POOL_A = addr(10)
export const POOL_B = addr(11)
const SOL = 'So11111111111111111111111111111111111111112'
export const PRICE = 0.002

export const tokenBody = {
  data: {
    id: `solana_${MINT}`,
    type: 'token',
    attributes: { address: MINT, name: 'Test Token', symbol: 'TEST', decimals: 6, image_url: 'missing.png', price_usd: String(PRICE), fdv_usd: '2000000', market_cap_usd: null, total_reserve_in_usd: '360000', volume_usd: { h24: '900000' }, normalized_total_supply: '1000000000' },
  },
}

export const infoBody = {
  data: {
    attributes: {
      address: MINT,
      developer_address: DEV,
      developer_holding_percentage: '6.0',
      gt_score: 61.5,
      holders: { count: 5000, distribution_percentage: { top_10: '30.1' } },
      mint_authority: 'no',
      freeze_authority: 'no',
    },
  },
}

const pool = (address: string, dex: string, reserve: number, base = true) => ({
  id: `solana_${address}`,
  type: 'pool',
  attributes: {
    address,
    name: 'TEST / SOL',
    base_token_price_usd: base ? String(PRICE) : '150',
    quote_token_price_usd: base ? '150' : String(PRICE),
    reserve_in_usd: String(reserve),
    pool_created_at: '2026-12-01T00:00:00Z',
    price_change_percentage: { h24: '12.5' },
    volume_usd: { h24: '500000' },
  },
  relationships: {
    base_token: { data: { id: `solana_${base ? MINT : SOL}` } },
    quote_token: { data: { id: `solana_${base ? SOL : MINT}` } },
    dex: { data: { id: dex } },
  },
})

export const poolsBody = { data: [pool(POOL_A, 'pumpswap', 300_000), pool(POOL_B, 'meteora-dlmm-pro', 60_000, false)] }

const holder = (address: string, pct: number, pnl: string | null, label: string | null = null) => ({
  rank: 1,
  address,
  label,
  amount: String(10_000_000 * pct),
  percentage: String(pct),
  value: String(10_000_000 * pct * PRICE),
  unrealized_pnl_percentage: pnl,
  total_buy_count: 4,
  total_sell_count: 1,
})

export const holdersBody = {
  data: { attributes: { holders: [holder(POOL_A, 8, null, 'LP'), holder(DEV, 6, '1450'), holder(WHALE, 4, '600'), holder(addr(12), 3, '2')] } },
}

export const tradersBody = { data: { attributes: { traders: [{ address: WHALE, realized_pnl_usd: '25000', name: null, label: null }] } } }

export function tradesBody(at = new Date().toISOString()) {
  return {
    data: [
      {
        attributes: {
          block_timestamp: at,
          block_number: 1,
          tx_hash: 'sellTx1',
          tx_from_address: WHALE,
          kind: 'sell',
          from_token_address: MINT,
          to_token_address: SOL,
          from_token_amount: '2500000',
          to_token_amount: '33',
          price_from_in_usd: String(PRICE),
          price_to_in_usd: '150',
          volume_in_usd: '5000',
          is_anomalous: false,
        },
      },
    ],
  }
}

/** Every route the token page needs, served from the fixtures above. */
export function marketRoutes(): [RegExp, (url: string) => unknown][] {
  return [
    [/\/tokens\/[^/]+\/info/, () => infoBody],
    [/\/tokens\/[^/]+\/pools/, () => poolsBody],
    [/\/tokens\/[^/]+\/top_holders/, () => holdersBody],
    [/\/tokens\/[^/]+\/top_traders/, () => tradersBody],
    [/\/pools\/[^/]+\/trades/, () => tradesBody()],
    [/\/pools\/[^/]+\/ohlcv/, () => ({ data: { attributes: { ohlcv_list: [[1765000000, 1, 1, 1, PRICE, 10]] } } })],
    [/\/simple\/networks\/solana\/token_price/, () => ({ data: { attributes: { token_prices: { [MINT]: String(PRICE) } } } })],
    [/\/networks\/solana\/tokens\/[^/?]+(\?|$)/, () => tokenBody],
  ]
}
