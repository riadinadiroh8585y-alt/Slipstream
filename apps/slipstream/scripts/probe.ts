/**
 * Probe: checks the CoinGecko key and prints the response *shape* of every endpoint the
 * simulator uses, for a few trending Solana tokens. Run: `npm run probe` (optionally
 * `npm run probe -- <mint> [<mint>…]`).
 *
 * Full responses go to data/probe/ (gitignored: raw CoinGecko data is never committed or
 * redistributed). The key is never printed. Adapted from Who Got Paid's probe script.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { CoinGeckoClient, CoinGeckoError, normalizePool, type Sourced } from '@slipstream/core'

const key = process.env.COINGECKO_API_KEY
if (!key) {
  console.error('COINGECKO_API_KEY is missing. Put it in .env at the repository root.')
  process.exit(1)
}
const plan = (process.env.COINGECKO_PLAN as 'pro' | 'demo' | undefined) ?? 'pro'
const cg = new CoinGeckoClient({ apiKey: key, plan, rpm: 120 })
const outDir = resolve(import.meta.dirname, '../../../data/probe')
mkdirSync(outDir, { recursive: true })

/** Compact type outline of a JSON value: keys and types, first array element only. */
function shape(value: unknown, depth = 0): unknown {
  if (depth > 6) return '…'
  if (Array.isArray(value)) return value.length ? [shape(value[0], depth + 1), `(${value.length} items)`] : []
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shape(v, depth + 1)]))
  }
  return value === null ? 'null' : typeof value
}

const results: { name: string; status: string }[] = []

async function probe(name: string, call: () => Promise<Sourced<unknown> | null>) {
  try {
    const res = await call()
    if (!res) {
      results.push({ name, status: '404 (not found)' })
      return null
    }
    writeFileSync(resolve(outDir, `${name}.json`), JSON.stringify(res, null, 2))
    writeFileSync(resolve(outDir, `${name}.shape.json`), JSON.stringify(shape(res.data), null, 2))
    results.push({ name, status: `ok  ${res.endpoint.split('?')[0]}` })
    return res
  } catch (err) {
    const status = err instanceof CoinGeckoError ? `${err.status}${err.isPlanRestricted ? ' (plan-restricted)' : ''}` : String(err)
    results.push({ name, status: `FAIL ${status}` })
    return null
  }
}

const keyInfo = (await probe('key', () => cg.key())) as Sourced<Record<string, unknown>> | null
if (keyInfo) {
  const k = keyInfo.data
  console.log(`plan=${k.plan} rpm=${k.rate_limit_request_per_minute} used=${k.current_total_monthly_calls}/${k.monthly_call_credit}`)
}

// Pick targets: CLI mints, otherwise fresh pools older than 30 minutes with some liquidity.
let mints = process.argv.slice(2)
const trending = (await probe('trending_pools', () => cg.trendingPools())) as Sourced<{ data: unknown[] }> | null
const pools = (trending?.data.data ?? []).map(normalizePool)
if (mints.length === 0) {
  mints = [...new Set(pools.filter((p) => (p.reserveUsd ?? 0) >= 20_000 && p.baseTokenAddress).map((p) => p.baseTokenAddress!))].slice(0, 3)
}
if (mints.length === 0 && pools[0]?.baseTokenAddress) mints = [pools[0].baseTokenAddress]
console.log(`targets: ${mints.join(', ') || '(none)'}`)

for (const [i, mint] of mints.entries()) {
  const tag = `t${i + 1}`
  const token = (await probe(`${tag}.token`, () => cg.token(mint))) as Sourced<any> | null
  await probe(`${tag}.info`, () => cg.tokenInfo(mint))
  await probe(`${tag}.top_holders`, () => cg.topHolders(mint))
  await probe(`${tag}.top_traders`, () => cg.topTraders(mint))
  await probe(`${tag}.holders_chart`, () => cg.holdersChart(mint, '7'))
  await probe(`${tag}.pools`, () => cg.tokenPools(mint))
  const poolId: string | undefined = token?.data?.data?.relationships?.top_pools?.data?.[0]?.id
  const pool = poolId?.replace(/^solana_/, '')
  if (pool) {
    await probe(`${tag}.pool`, () => cg.pool(pool))
    await probe(`${tag}.trades`, () => cg.poolTrades(pool))
    await probe(`${tag}.ohlcv`, () => cg.poolOhlcv(pool, 'minute', { aggregate: 5, limit: 50 }))
    if (i === 0) await probe('pools_multi', () => cg.poolsMulti([pool]))
  }
}

console.log('\nendpoint results:')
for (const r of results) console.log(`  ${r.name.padEnd(18)} ${r.status}`)
console.log(`\nfull responses and shapes: ${outDir}`)
