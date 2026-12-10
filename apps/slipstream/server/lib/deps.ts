import { CoinGeckoClient } from '@slipstream/core'
import { Auth } from './auth/session.ts'
import type { Database } from './db/index.ts'
import type { Env } from './env.ts'
import { JupiterClient } from './jupiter.ts'
import { EventHub } from './events.ts'

/** Everything a route or job needs, built once at boot (tests build their own). Pattern from Who Got Paid. */
export interface Deps {
  cfg: Env
  database: Database
  /** Null when no key is configured: pages that need live data answer 503 with a clear message. */
  coingecko: CoinGeckoClient | null
  jupiter: JupiterClient | null
  auth: Auth
  events: EventHub
  usage: { calls: number }
  version: string
}

export function buildDeps(cfg: Env, database: Database, overrides: Partial<Pick<Deps, 'coingecko' | 'jupiter'>> = {}): Deps {
  const usage = { calls: 0 }
  const coingecko =
    'coingecko' in overrides
      ? overrides.coingecko!
      : cfg.COINGECKO_API_KEY
        ? new CoinGeckoClient({
            apiKey: cfg.COINGECKO_API_KEY,
            plan: cfg.COINGECKO_PLAN,
            rpm: cfg.COINGECKO_RPM,
            onRequest: () => {
              usage.calls += 1
            },
          })
        : null
  const jupiter = 'jupiter' in overrides ? overrides.jupiter! : cfg.JUPITER_ENABLED ? new JupiterClient({ apiKey: cfg.JUPITER_API_KEY }) : null
  return { cfg, database, coingecko, jupiter, auth: new Auth(database, cfg), events: new EventHub(), usage, version: '0.1.0' }
}
