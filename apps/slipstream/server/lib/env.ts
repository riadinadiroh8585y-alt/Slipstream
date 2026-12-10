import { z } from 'zod'

/**
 * Process configuration, validated once at boot: a wrong value stops the server with a clear
 * message. Adapted from Who Got Paid (apps/api/src/env.ts), which took it from Autonomous Launchpad.
 */

const flag = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((value) => {
      if (value === undefined || value.trim() === '') return fallback
      return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase())
    })

const list = z
  .string()
  .optional()
  .transform((value) =>
    (value ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  )

const EnvSchema = z.object({
  APP_ENV: z.enum(['development', 'production', 'test']).default('development'),
  ALLOWED_ORIGINS: list,
  TRUST_PROXY: flag(false),
  /** Public URL of the app (same origin as the API in production). */
  PUBLIC_URL: z.string().url().default('http://localhost:5174'),
  COOKIE_SECURE: flag(false),
  DATABASE_URL: z.string().default('file:./data/slipstream.db'),
  DATABASE_AUTH_TOKEN: z.string().optional(),

  COINGECKO_API_KEY: z.string().default(''),
  COINGECKO_PLAN: z.enum(['pro', 'demo']).default('pro'),
  /** This process's share of the plan's per-minute limit (the hackathon key is shared). */
  COINGECKO_RPM: z.coerce.number().int().min(1).max(500).default(100),

  /** Jupiter Swap v2. The key is optional (keyless works at a lower rate) and stays server-side. */
  JUPITER_API_KEY: z.string().optional(),
  JUPITER_ENABLED: flag(true),
  /** Live (mainnet) swaps signed in the user's wallet. Off by default: paper trading needs nothing. */
  LIVE_TRADING_ENABLED: flag(false),
  LIVE_MAX_SIZE_USD: z.coerce.number().min(1).max(1000).default(25),

  /** Background jobs: guard, paper fills, accuracy sampling. They only call CoinGecko when there is work. */
  JOBS_ENABLED: flag(true),
  /** Keep the top 3 trending tokens cached (about 19 CoinGecko calls per minute). */
  WARM_TRENDING: flag(true),
  GUARD_MIN_SELL_USD: z.coerce.number().min(0).default(2000),
  PAPER_STARTING_CASH_USD: z.coerce.number().min(100).default(10_000),
  /** Public data endpoints, per IP per minute. Upstream calls are capped separately (COINGECKO_RPM, cache). */
  SIM_PER_MINUTE: z.coerce.number().int().min(1).max(5000).default(240),
})

export type Env = z.infer<typeof EnvSchema> & { allowedOrigins: string[]; publicOrigin: string }

export class ConfigError extends Error {}

const DEV_ORIGINS = ['http://127.0.0.1:5174', 'http://localhost:5174']

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // `KEY=` in .env means "not set", so empty values fall back to defaults.
  const parsed = EnvSchema.safeParse(Object.fromEntries(Object.entries(source).filter(([, v]) => v !== '')))
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
    throw new ConfigError(`Invalid configuration: ${problems}`)
  }
  const cfg = parsed.data
  const publicOrigin = new URL(cfg.PUBLIC_URL).origin
  return {
    ...cfg,
    publicOrigin,
    allowedOrigins: [...new Set([...cfg.ALLOWED_ORIGINS, publicOrigin, ...(cfg.APP_ENV === 'production' ? [] : DEV_ORIGINS)])],
  }
}
