import { randomBytes } from 'node:crypto'
import { and, asc, desc, eq, inArray } from 'drizzle-orm'
import { PLAN_MIN_SIZE_USD, type GuardEvent, type Order, type Plan, type PlanDraft, type PlanRequest, type Portfolio, type SimResult, type SwapResult, type SwapToSign } from '@slipstream/shared'
import { atPrice, buyNow, exitScore, fillNow, maxSafeSize, replay, solveStop, takeProfitTranches, type Market } from '@slipstream/sim'
import { loadMarket, requireCoinGecko, type TokenMarket } from '../data/market.ts'
import type { Deps } from '../deps.ts'
import { badRequest, conflict, forbidden, notFound, unavailable } from '../errors.ts'
import { fromBaseUnits, SOL_DECIMALS, SOL_MINT, toBaseUnits } from '../jupiter.ts'
import { sameMessage } from '../txguard.ts'

const id = (prefix: string) => `${prefix}_${randomBytes(9).toString('base64url')}`
const now = () => new Date().toISOString()

type PlanRow = typeof import('../db/schema.ts').plans.$inferSelect
type OrderRow = typeof import('../db/schema.ts').orders.$inferSelect

export function toOrder(o: OrderRow): Order {
  return {
    id: o.id,
    kind: o.kind as Order['kind'],
    triggerPriceUsd: o.triggerPriceUsd,
    sellPct: o.sellPct,
    status: o.status as Order['status'],
    expectedFillUsd: o.expectedFillUsd,
    filledPriceUsd: o.filledPriceUsd,
    filledAt: o.filledAt,
    tx: o.tx,
    note: o.note,
  }
}

export async function getPlan(deps: Deps, planId: string): Promise<Plan> {
  const { db, t } = deps.database
  const [row] = await db.select().from(t.plans).where(eq(t.plans.id, planId)).limit(1)
  if (!row) throw notFound('No plan with this id.')
  return hydrate(deps, row)
}

async function hydrate(deps: Deps, row: PlanRow): Promise<Plan> {
  const { db, t } = deps.database
  const [orders, events] = await Promise.all([
    db.select().from(t.orders).where(eq(t.orders.planId, row.id)).orderBy(asc(t.orders.seq)),
    db.select().from(t.guardEvents).where(eq(t.guardEvents.planId, row.id)).orderBy(desc(t.guardEvents.at)),
  ])
  const value = row.tokens !== null && row.lastPriceUsd !== null ? row.tokens * row.lastPriceUsd : null
  const pnlPct =
    row.status === 'active' && value !== null ? ((value + row.realizedUsd) / row.sizeUsd - 1) * 100 : row.status === 'closed' ? (row.realizedUsd / row.sizeUsd - 1) * 100 : null
  return {
    id: row.id,
    wallet: row.wallet,
    mint: row.mint,
    symbol: row.symbol,
    mode: row.mode as Plan['mode'],
    status: row.status as Plan['status'],
    sizeUsd: row.sizeUsd,
    maxLossPct: row.maxLossPct,
    entryPriceUsd: row.entryPriceUsd,
    tokens: row.tokens,
    slTriggerPriceUsd: row.slPriceUsd,
    lastPriceUsd: row.lastPriceUsd,
    pnlPct,
    createdAt: row.createdAt,
    orders: orders.map(toOrder),
    events: events.map(
      (e): GuardEvent => ({ id: e.id, at: e.at, wallet: e.wallet, label: e.label, soldUsd: e.soldUsd, unrealizedPnlPct: e.pnlPct, action: e.action, tx: e.tradeTx }),
    ),
    sim: row.simJson ? JSON.parse(row.simJson) : null,
  }
}

export async function ownPlan(deps: Deps, planId: string, wallet: string): Promise<PlanRow> {
  const { db, t } = deps.database
  const [row] = await db.select().from(t.plans).where(eq(t.plans.id, planId)).limit(1)
  if (!row) throw notFound('No plan with this id.')
  if (row.wallet !== wallet) throw forbidden('This plan belongs to another wallet.')
  return row
}

/** Builds a plan from the simulator: SL trigger solved for the loss limit, TP split by impact. */
export async function createPlan(deps: Deps, wallet: string, req: PlanRequest): Promise<PlanDraft> {
  const cfg = deps.cfg
  const minSize = PLAN_MIN_SIZE_USD[req.mode]
  if (req.sizeUsd < minSize) throw badRequest(`${req.mode === 'live' ? 'Live' : 'Paper'} plans start at $${minSize}.`, 'size_min')
  if (req.mode === 'live') {
    if (!cfg.LIVE_TRADING_ENABLED || !deps.jupiter) throw forbidden('Live trading is disabled on this server. Use paper mode.', 'live_disabled')
    if (req.sizeUsd > cfg.LIVE_MAX_SIZE_USD) throw badRequest(`Live plans are capped at $${cfg.LIVE_MAX_SIZE_USD} while this is experimental.`, 'live_cap')
  }
  const m = await loadMarket(requireCoinGecko(deps.coingecko), req.mint)
  if (m.model.length === 0) throw badRequest('This token has no pool deep enough to simulate.', 'no_liquidity')
  const stop = solveStop(m.market, req.sizeUsd, req.maxLossPct)
  const sim = replay(m.market, { sizeUsd: req.sizeUsd, stopPct: stop.stopPct, scenario: 'insiders' })
  const tranches = takeProfitTranches(m.market, req.sizeUsd, req.tp)
  const total = m.pools.reduce((s, p) => s + p.reserveUsd, 0)
  const summary: Pick<SimResult, 'exitScore' | 'realistic' | 'naive' | 'maxSafeSizeUsd'> = {
    exitScore: exitScore(m.market, total, m.info?.developerHoldingPct ?? null),
    naive: { exitPriceUsd: sim.triggerPriceUsd, lossPct: sim.naiveLossPct },
    realistic: { exitPriceUsd: sim.realisticExitPriceUsd, lossPct: sim.realisticLossPct, slippagePct: sim.slippagePct, sellersAhead: sim.sellersAhead, usdAhead: sim.usdAhead },
    maxSafeSizeUsd: maxSafeSize(m.market, stop.stopPct, req.maxLossPct),
  }
  const planId = id('pl')
  const { db, t } = deps.database
  await db.insert(t.plans).values({
    id: planId,
    wallet,
    mint: req.mint,
    symbol: m.token.symbol || req.mint.slice(0, 4),
    decimals: m.token.decimals,
    mode: req.mode,
    status: 'draft',
    sizeUsd: req.sizeUsd,
    maxLossPct: req.maxLossPct,
    slTriggerPct: stop.stopPct,
    slPriceUsd: sim.triggerPriceUsd,
    lastPriceUsd: sim.spotPriceUsd,
    poolsJson: JSON.stringify(m.pools.slice(0, 3).map((p) => p.address)),
    simJson: JSON.stringify(summary),
    createdAt: now(),
  })
  let seq = 0
  const rows = [
    { kind: 'entry', triggerPriceUsd: null, sellPct: 0, expectedFillUsd: sim.entryAvgPriceUsd, note: `Buy $${req.sizeUsd} (expected impact ${sim.entryImpactPct.toFixed(2)}%)` },
    { kind: 'sl', triggerPriceUsd: sim.triggerPriceUsd, sellPct: 100, expectedFillUsd: sim.realisticExitPriceUsd, note: stop.note },
    ...tranches.map((tr) => ({
      kind: 'tp',
      triggerPriceUsd: tr.triggerPriceUsd,
      sellPct: tr.sellPct,
      expectedFillUsd: null,
      note: `${tr.multiple}× take-profit, impact ${tr.impactPct.toFixed(2)}%`,
    })),
  ]
  await db.insert(t.orders).values(rows.map((r) => ({ ...r, id: id('or'), planId, status: 'planned', seq: seq++ })))
  return { plan: await getPlan(deps, planId), slTriggerPct: stop.stopPct, slNote: stop.note }
}

async function paperAccount(deps: Deps, wallet: string) {
  const { db, t } = deps.database
  const [row] = await db.select().from(t.paperAccounts).where(eq(t.paperAccounts.wallet, wallet)).limit(1)
  if (row) return row
  const fresh = { wallet, cashUsd: deps.cfg.PAPER_STARTING_CASH_USD, realizedPnlUsd: 0, createdAt: now() }
  await db.insert(t.paperAccounts).values(fresh).onConflictDoNothing()
  return fresh
}

/** Re-anchors the planned SL/TP triggers to the real entry price (the plan was built on an estimate). */
async function anchorOrders(deps: Deps, row: PlanRow, entryPrice: number): Promise<number> {
  const { db, t } = deps.database
  const orders = await db.select().from(t.orders).where(eq(t.orders.planId, row.id))
  const estimate = orders.find((o) => o.kind === 'entry')?.expectedFillUsd ?? entryPrice
  const scale = estimate > 0 ? entryPrice / estimate : 1
  const slPrice = entryPrice * (1 - row.slTriggerPct / 100)
  for (const o of orders) {
    if (o.kind === 'sl') await db.update(t.orders).set({ triggerPriceUsd: slPrice }).where(eq(t.orders.id, o.id))
    if (o.kind === 'tp' && o.triggerPriceUsd) await db.update(t.orders).set({ triggerPriceUsd: o.triggerPriceUsd * scale }).where(eq(t.orders.id, o.id))
  }
  return slPrice
}

/** Paper: fills the entry at the simulated price. Live: returns the Jupiter swap for the wallet to sign. */
export async function activatePlan(deps: Deps, wallet: string, planId: string): Promise<{ plan: Plan; toSign: SwapToSign | null }> {
  const row = await ownPlan(deps, planId, wallet)
  if (row.status !== 'draft') throw conflict('This plan is already active or closed.')
  const { db, t } = deps.database
  if (row.mode === 'paper') {
    const account = await paperAccount(deps, wallet)
    if (account.cashUsd < row.sizeUsd) throw badRequest(`Not enough paper cash: $${account.cashUsd.toFixed(2)} left.`, 'insufficient_cash')
    const m = await loadMarket(requireCoinGecko(deps.coingecko), row.mint)
    const fill = buyNow(m.market, row.sizeUsd)
    if (!(fill.tokens > 0)) throw badRequest('No liquidity to fill this entry.', 'no_liquidity')
    const slPrice = await anchorOrders(deps, row, fill.avgPriceUsd)
    await db.update(t.paperAccounts).set({ cashUsd: account.cashUsd - row.sizeUsd }).where(eq(t.paperAccounts.wallet, wallet))
    await db
      .update(t.plans)
      .set({ status: 'active', entryPriceUsd: fill.avgPriceUsd, tokens: fill.tokens, slPriceUsd: slPrice, lastPriceUsd: fill.avgPriceUsd, activatedAt: now() })
      .where(eq(t.plans.id, planId))
    await db
      .update(t.orders)
      .set({ status: 'filled', filledPriceUsd: fill.avgPriceUsd, filledUsd: row.sizeUsd, filledAt: now(), note: 'Paper fill at the simulated price (pool depth, fees)' })
      .where(and(eq(t.orders.planId, planId), eq(t.orders.kind, 'entry')))
    return { plan: await getPlan(deps, planId), toSign: null }
  }
  return { plan: await getPlan(deps, planId), toSign: await prepareSwap(deps, row, 'entry_swap') }
}

/** Builds the Jupiter Swap v2 transaction for a live entry (SOL → token) or exit (token → SOL). */
async function prepareSwap(deps: Deps, row: PlanRow, purpose: SwapToSign['purpose']): Promise<SwapToSign> {
  if (!deps.jupiter || !deps.cfg.LIVE_TRADING_ENABLED) throw forbidden('Live trading is disabled on this server.', 'live_disabled')
  const { db, t } = deps.database
  let inputMint: string
  let outputMint: string
  let amount: string
  if (purpose === 'entry_swap') {
    const prices = await requireCoinGecko(deps.coingecko).simplePrice(['solana'])
    const sol = Number((prices.data as any)?.solana?.usd)
    if (!(sol > 0)) throw unavailable('SOL price is unavailable right now.')
    inputMint = SOL_MINT
    outputMint = row.mint
    amount = toBaseUnits(row.sizeUsd / sol, SOL_DECIMALS)
  } else {
    if (!row.tokensRaw || row.tokensRaw === '0') throw conflict('This plan holds no tokens to sell.')
    inputMint = row.mint
    outputMint = SOL_MINT
    amount = row.tokensRaw
  }
  const order = await deps.jupiter.order({ inputMint, outputMint, amount, taker: row.wallet })
  const kind = purpose === 'entry_swap' ? 'entry' : 'exit'
  const [existing] = await db
    .select()
    .from(t.orders)
    .where(and(eq(t.orders.planId, row.id), eq(t.orders.kind, kind)))
    .limit(1)
  const fields = { status: 'pending', requestId: order.requestId, builtTx: order.transaction, note: `Waiting for your wallet signature (Jupiter ${order.router ?? 'Swap v2'})` }
  if (existing) await db.update(t.orders).set(fields).where(eq(t.orders.id, existing.id))
  else await db.insert(t.orders).values({ id: id('or'), planId: row.id, kind, triggerPriceUsd: null, sellPct: 100, seq: 99, ...fields })
  return { purpose, requestId: order.requestId!, transaction: order.transaction!, inAmount: order.inAmount, outAmount: order.outAmount, inputMint, outputMint }
}

export async function prepareExit(deps: Deps, wallet: string, planId: string): Promise<{ plan: Plan; toSign: SwapToSign | null }> {
  const row = await ownPlan(deps, planId, wallet)
  if (row.status !== 'active') throw conflict('Only an active plan can be exited.')
  if (row.mode === 'live') return { plan: await getPlan(deps, planId), toSign: await prepareSwap(deps, row, 'exit_swap') }
  const m = await loadMarket(requireCoinGecko(deps.coingecko), row.mint)
  await closePaper(deps, row, m, 'exit', 'Manual exit at the simulated fill')
  return { plan: await getPlan(deps, planId), toSign: null }
}

/** Sends the wallet-signed swap to Jupiter after checking the wallet changed nothing but signatures. */
export async function submitSwap(deps: Deps, wallet: string, planId: string, requestId: string, signedTransaction: string): Promise<SwapResult> {
  const row = await ownPlan(deps, planId, wallet)
  if (!deps.jupiter) throw forbidden('Live trading is disabled on this server.', 'live_disabled')
  const { db, t } = deps.database
  const [order] = await db
    .select()
    .from(t.orders)
    .where(and(eq(t.orders.planId, planId), eq(t.orders.requestId, requestId), eq(t.orders.status, 'pending')))
    .limit(1)
  if (!order || !order.builtTx) throw conflict('No swap is waiting for this signature. Prepare it again.')
  if (!sameMessage(order.builtTx, signedTransaction)) throw badRequest('The signed transaction differs from the one Jupiter built.', 'tx_mismatch')
  const purpose: SwapToSign['purpose'] = order.kind === 'entry' ? 'entry_swap' : 'exit_swap'
  const result = await deps.jupiter.execute(signedTransaction, requestId)
  if (result.status !== 'Success') {
    await db.update(t.orders).set({ status: 'planned', note: `Swap failed: ${result.error ?? 'unknown error'}` }).where(eq(t.orders.id, order.id))
    return { purpose, status: 'Failed', signature: result.signature, error: result.error ?? 'The swap failed.' }
  }
  const decimals = row.decimals ?? 6
  if (purpose === 'entry_swap') {
    const raw = result.totalOutputAmount ?? '0'
    const tokens = fromBaseUnits(raw, decimals)
    const entryPrice = tokens > 0 ? row.sizeUsd / tokens : null
    const slPrice = entryPrice ? await anchorOrders(deps, row, entryPrice) : row.slPriceUsd
    await db
      .update(t.plans)
      .set({ status: 'active', tokensRaw: raw, tokens, entryPriceUsd: entryPrice, slPriceUsd: slPrice, lastPriceUsd: entryPrice, activatedAt: now() })
      .where(eq(t.plans.id, planId))
    await db
      .update(t.orders)
      .set({ status: 'filled', tx: result.signature, filledAt: now(), filledPriceUsd: entryPrice, filledUsd: row.sizeUsd, note: 'Filled on mainnet via Jupiter Swap v2' })
      .where(eq(t.orders.id, order.id))
  } else {
    const prices = await requireCoinGecko(deps.coingecko).simplePrice(['solana'])
    const sol = Number((prices.data as any)?.solana?.usd) || 0
    const usd = fromBaseUnits(result.totalOutputAmount ?? '0', SOL_DECIMALS) * sol
    await db
      .update(t.plans)
      .set({ status: 'closed', closedAt: now(), tokens: 0, tokensRaw: '0', realizedUsd: row.realizedUsd + usd })
      .where(eq(t.plans.id, planId))
    await db
      .update(t.orders)
      .set({ status: 'filled', tx: result.signature, filledAt: now(), filledUsd: usd, filledPriceUsd: row.tokens ? usd / row.tokens : null, note: 'Exited on mainnet via Jupiter Swap v2' })
      .where(eq(t.orders.id, order.id))
    await db
      .update(t.orders)
      .set({ status: 'cancelled' })
      .where(and(eq(t.orders.planId, planId), inArray(t.orders.kind, ['sl', 'tp']), eq(t.orders.status, 'planned')))
  }
  deps.events.publish(planId, 'plan.updated', { status: purpose === 'entry_swap' ? 'active' : 'closed' })
  return { purpose, status: 'Success', signature: result.signature, error: null }
}

/** Sells the whole remaining paper position at the realistic fill and closes the plan. */
/** The market with every pool re-priced to the latest token price (pool data is cached up to 30 s). */
const marketAt = (m: TokenMarket, priceUsd: number | null): Market => (priceUsd && priceUsd > 0 ? { ...m.market, pools: atPrice(m.market.pools, priceUsd) } : m.market)

export async function closePaper(deps: Deps, row: PlanRow, m: TokenMarket, kind: 'sl' | 'exit', note: string): Promise<void> {
  const { db, t } = deps.database
  const tokens = row.tokens ?? 0
  const fill = fillNow(marketAt(m, row.lastPriceUsd), tokens)
  const account = await paperAccount(deps, row.wallet)
  const realized = row.realizedUsd + fill.usd
  await db
    .update(t.paperAccounts)
    .set({ cashUsd: account.cashUsd + fill.usd, realizedPnlUsd: account.realizedPnlUsd + (realized - row.sizeUsd) })
    .where(eq(t.paperAccounts.wallet, row.wallet))
  await db.update(t.plans).set({ status: 'closed', tokens: 0, realizedUsd: realized, closedAt: now() }).where(eq(t.plans.id, row.id))
  if (kind === 'sl') {
    await db
      .update(t.orders)
      .set({ status: 'filled', filledPriceUsd: fill.avgPriceUsd, filledUsd: fill.usd, filledAt: now(), note })
      .where(and(eq(t.orders.planId, row.id), eq(t.orders.kind, 'sl')))
  } else {
    await db.insert(t.orders).values({ id: id('or'), planId: row.id, kind: 'exit', triggerPriceUsd: null, sellPct: 100, status: 'filled', filledPriceUsd: fill.avgPriceUsd, filledUsd: fill.usd, filledAt: now(), note, seq: 99 })
  }
  await db
    .update(t.orders)
    .set({ status: 'cancelled' })
    .where(and(eq(t.orders.planId, row.id), inArray(t.orders.kind, ['sl', 'tp']), eq(t.orders.status, 'planned')))
  deps.events.publish(row.id, 'order.filled', { kind, priceUsd: fill.avgPriceUsd, usd: fill.usd })
}

/** Paper: sells one TP tranche (a share of the original position) at the realistic fill. */
export async function fillPaperTp(deps: Deps, row: PlanRow, order: OrderRow, m: TokenMarket): Promise<void> {
  const { db, t } = deps.database
  const original = row.entryPriceUsd ? row.sizeUsd / row.entryPriceUsd : (row.tokens ?? 0)
  const tokens = Math.min(row.tokens ?? 0, (original * order.sellPct) / 100)
  if (!(tokens > 0)) return
  const fill = fillNow(marketAt(m, row.lastPriceUsd), tokens)
  const account = await paperAccount(deps, row.wallet)
  await db.update(t.paperAccounts).set({ cashUsd: account.cashUsd + fill.usd }).where(eq(t.paperAccounts.wallet, row.wallet))
  const left = (row.tokens ?? 0) - tokens
  const closing = left <= original * 1e-6
  await db
    .update(t.plans)
    .set({ tokens: closing ? 0 : left, realizedUsd: row.realizedUsd + fill.usd, ...(closing ? { status: 'closed', closedAt: now() } : {}) })
    .where(eq(t.plans.id, row.id))
  await db.update(t.orders).set({ status: 'filled', filledPriceUsd: fill.avgPriceUsd, filledUsd: fill.usd, filledAt: now() }).where(eq(t.orders.id, order.id))
  if (closing) {
    const realized = row.realizedUsd + fill.usd
    await db
      .update(t.paperAccounts)
      .set({ realizedPnlUsd: account.realizedPnlUsd + (realized - row.sizeUsd) })
      .where(eq(t.paperAccounts.wallet, row.wallet))
    await db
      .update(t.orders)
      .set({ status: 'cancelled' })
      .where(and(eq(t.orders.planId, row.id), eq(t.orders.status, 'planned')))
  }
  deps.events.publish(row.id, 'order.filled', { kind: 'tp', priceUsd: fill.avgPriceUsd, usd: fill.usd })
}

/** Moves the stop up (never down). Paper applies it; live plans track it for "exit now" alerts. */
export async function tightenPlan(deps: Deps, wallet: string, planId: string, stopPriceUsd: number): Promise<Plan> {
  const row = await ownPlan(deps, planId, wallet)
  if (row.status !== 'active') throw conflict('Only an active plan can be tightened.')
  if (!(stopPriceUsd > (row.slPriceUsd ?? 0))) throw badRequest('A stop can only move up.', 'stop_down')
  if (row.lastPriceUsd !== null && stopPriceUsd >= row.lastPriceUsd) throw badRequest('The stop must stay below the current price.', 'stop_above_price')
  await setStop(deps, row.id, stopPriceUsd)
  return getPlan(deps, planId)
}

export async function setStop(deps: Deps, planId: string, priceUsd: number): Promise<void> {
  const { db, t } = deps.database
  await db.update(t.plans).set({ slPriceUsd: priceUsd }).where(eq(t.plans.id, planId))
  await db
    .update(t.orders)
    .set({ triggerPriceUsd: priceUsd })
    .where(and(eq(t.orders.planId, planId), eq(t.orders.kind, 'sl'), eq(t.orders.status, 'planned')))
}

export async function cancelPlan(deps: Deps, wallet: string, planId: string): Promise<Plan> {
  const row = await ownPlan(deps, planId, wallet)
  if (row.status !== 'draft') throw conflict('Only a draft can be cancelled. Use "Exit now" for an active plan.')
  const { db, t } = deps.database
  await db.update(t.plans).set({ status: 'cancelled', closedAt: now() }).where(eq(t.plans.id, planId))
  await db.update(t.orders).set({ status: 'cancelled' }).where(eq(t.orders.planId, planId))
  return getPlan(deps, planId)
}

export async function listPlans(deps: Deps, wallet: string): Promise<Plan[]> {
  const { db, t } = deps.database
  const rows = await db.select().from(t.plans).where(eq(t.plans.wallet, wallet)).orderBy(desc(t.plans.createdAt)).limit(50)
  return Promise.all(rows.map((r) => hydrate(deps, r)))
}

export async function portfolio(deps: Deps, wallet: string): Promise<Portfolio> {
  const account = await paperAccount(deps, wallet)
  const plans = await listPlans(deps, wallet)
  const positions = plans
    .filter((p) => p.mode === 'paper' && p.status === 'active' && (p.tokens ?? 0) > 0)
    .map((p) => ({
      planId: p.id,
      mint: p.mint,
      symbol: p.symbol,
      tokens: p.tokens!,
      avgPriceUsd: p.entryPriceUsd ?? 0,
      markPriceUsd: p.lastPriceUsd,
      valueUsd: p.lastPriceUsd !== null ? p.tokens! * p.lastPriceUsd : null,
      pnlPct: p.pnlPct,
    }))
  return { wallet, cashUsd: account.cashUsd, startingCashUsd: deps.cfg.PAPER_STARTING_CASH_USD, realizedPnlUsd: account.realizedPnlUsd, positions, plans }
}
