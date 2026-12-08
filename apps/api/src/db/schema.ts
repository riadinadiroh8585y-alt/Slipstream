import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

/**
 * Storage: sessions (wallet sign-in), plans with their orders and guard events, paper accounts,
 * and accuracy samples. JSON columns hold derived numbers only, never raw CoinGecko responses.
 * All times are ISO strings, except session/challenge expiries (epoch ms, compared in SQL).
 */

export const sessions = sqliteTable('sessions', {
  idHash: text('id_hash').primaryKey(),
  actorId: text('actor_id').notNull(),
  wallet: text('wallet'),
  createdAt: integer('created_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
})

export const authChallenges = sqliteTable('auth_challenges', {
  id: text('id').primaryKey(),
  wallet: text('wallet').notNull(),
  message: text('message').notNull(),
  expiresAt: integer('expires_at').notNull(),
  usedAt: integer('used_at'),
})

export const plans = sqliteTable(
  'plans',
  {
    id: text('id').primaryKey(),
    wallet: text('wallet').notNull(),
    mint: text('mint').notNull(),
    symbol: text('symbol').notNull(),
    decimals: integer('decimals'),
    /** 'paper' | 'live' */
    mode: text('mode').notNull(),
    /** 'draft' | 'active' | 'closed' | 'cancelled' */
    status: text('status').notNull(),
    sizeUsd: real('size_usd').notNull(),
    maxLossPct: real('max_loss_pct').notNull(),
    slTriggerPct: real('sl_trigger_pct').notNull(),
    slPriceUsd: real('sl_price_usd'),
    entryPriceUsd: real('entry_price_usd'),
    tokens: real('tokens'),
    /** Live mode: token amount in base units received by the entry swap. */
    tokensRaw: text('tokens_raw'),
    lastPriceUsd: real('last_price_usd'),
    realizedUsd: real('realized_usd').notNull().default(0),
    /** Pools the guard watches (JSON array of addresses). */
    poolsJson: text('pools_json').notNull().default('[]'),
    simJson: text('sim_json'),
    createdAt: text('created_at').notNull(),
    activatedAt: text('activated_at'),
    closedAt: text('closed_at'),
  },
  (t) => [index('plans_wallet').on(t.wallet, t.createdAt), index('plans_status').on(t.status)],
)

export const orders = sqliteTable(
  'orders',
  {
    id: text('id').primaryKey(),
    planId: text('plan_id').notNull(),
    /** 'entry' | 'tp' | 'sl' | 'exit' */
    kind: text('kind').notNull(),
    triggerPriceUsd: real('trigger_price_usd'),
    sellPct: real('sell_pct').notNull(),
    /** 'planned' | 'pending' | 'filled' | 'cancelled' */
    status: text('status').notNull(),
    expectedFillUsd: real('expected_fill_usd'),
    filledPriceUsd: real('filled_price_usd'),
    filledUsd: real('filled_usd'),
    filledAt: text('filled_at'),
    tx: text('tx'),
    /** Jupiter requestId of a swap waiting for the user's signature. */
    requestId: text('request_id'),
    /** Base64 message of the unsigned Jupiter transaction, to check what comes back signed. */
    builtTx: text('built_tx'),
    note: text('note'),
    seq: integer('seq').notNull().default(0),
  },
  (t) => [index('orders_plan').on(t.planId, t.seq)],
)

export const guardEvents = sqliteTable(
  'guard_events',
  {
    id: text('id').primaryKey(),
    planId: text('plan_id').notNull(),
    at: text('at').notNull(),
    wallet: text('wallet').notNull(),
    label: text('label'),
    soldUsd: real('sold_usd').notNull(),
    pnlPct: real('pnl_pct'),
    action: text('action').notNull(),
    tradeTx: text('trade_tx').notNull(),
  },
  (t) => [uniqueIndex('guard_events_trade').on(t.planId, t.tradeTx), index('guard_events_plan').on(t.planId, t.at)],
)

export const paperAccounts = sqliteTable('paper_accounts', {
  wallet: text('wallet').primaryKey(),
  cashUsd: real('cash_usd').notNull(),
  realizedPnlUsd: real('realized_pnl_usd').notNull().default(0),
  createdAt: text('created_at').notNull(),
})

export const accuracySamples = sqliteTable(
  'accuracy_samples',
  {
    tradeTx: text('trade_tx').primaryKey(),
    pool: text('pool').notNull(),
    mint: text('mint').notNull(),
    dex: text('dex').notNull(),
    at: text('at').notNull(),
    sizeUsd: real('size_usd').notNull(),
    predictedPct: real('predicted_pct').notNull(),
    actualPct: real('actual_pct').notNull(),
  },
  (t) => [index('accuracy_at').on(t.at)],
)

export const jobRuns = sqliteTable(
  'job_runs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    job: text('job').notNull(),
    startedAt: text('started_at').notNull(),
    finishedAt: text('finished_at'),
    ok: integer('ok', { mode: 'boolean' }),
    error: text('error'),
    statsJson: text('stats_json'),
  },
  (t) => [index('job_runs_job').on(t.job, t.startedAt)],
)

export const rateLimits = sqliteTable(
  'rate_limits',
  {
    key: text('key').notNull(),
    windowStart: integer('window_start').notNull(),
    count: integer('count').notNull(),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
)
