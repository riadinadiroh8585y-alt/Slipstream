import type { HolderRole, QueueHolder, Scenario } from '@slipstream/shared'
import { AHEAD_Q, Q_WEIGHTS, SCENARIOS } from './weights.ts'

/** One holder as the data layer delivers it (top_holders, or an aggregate fallback). */
export interface HolderInput {
  address: string
  label: string | null
  pctSupply: number
  tokens: number
  valueUsd: number
  unrealizedPnlPct: number | null
  buyCount: number | null
  sellCount: number | null
  /** Set for synthetic rows built from /info aggregates (reduced accuracy). */
  aggregate?: boolean
}

export interface QueueContext {
  developer: string | null
  /** Pool and vault addresses of the token: their balances are liquidity, not sellers. */
  poolAddresses: Set<string>
  /** USD each wallet sold in the last hour, from pool trades. */
  soldLastHourUsd: Map<string, number>
}

const EXCLUDE_LABEL = /\b(lp|pool|vault|amm|exchange|cex|program|burn|bonding)\b/i
const EARLY_LABEL = /sniper|early|insider|bundl|dev|team|creator/i

export const sigmoid = (x: number) => 1 / (1 + Math.exp(-x))

export function exclusionReason(h: HolderInput, ctx: QueueContext): string | null {
  if (ctx.poolAddresses.has(h.address)) return 'pool reserve'
  if (h.label && EXCLUDE_LABEL.test(h.label)) return h.label.toUpperCase() === 'LP' ? 'liquidity pool' : `labelled "${h.label}"`
  return null
}

export function roleOf(h: HolderInput, ctx: QueueContext): HolderRole {
  if (h.aggregate) return h.address === ctx.developer ? 'developer' : 'aggregate'
  if (ctx.developer && h.address === ctx.developer) return 'developer'
  if (h.label && EARLY_LABEL.test(h.label)) return 'early'
  return 'holder'
}

/** Sell probability (0–1) of one holder in one scenario, with the reasons behind it. */
export function sellProbability(h: HolderInput, ctx: QueueContext, scenario: Scenario): { q: number; reasons: string[] } {
  const role = roleOf(h, ctx)
  const reasons: string[] = []
  let z = SCENARIOS[scenario].bias
  const pnl = h.unrealizedPnlPct
  if (pnl !== null && pnl > 0) {
    z += Q_WEIGHTS.pnl * Math.log1p(pnl / 100)
    reasons.push(`+${Math.round(pnl).toLocaleString('en-US')}% unrealized`)
  } else if (pnl !== null && pnl < 0) {
    reasons.push(`${Math.round(pnl)}% underwater`)
  }
  if (role === 'developer') {
    z += Q_WEIGHTS.developer
    reasons.unshift('developer wallet')
  }
  if (role === 'early') {
    z += Q_WEIGHTS.early
    reasons.push(`labelled "${h.label}"`)
  }
  const sold = ctx.soldLastHourUsd.get(h.address) ?? 0
  if (sold > 0) {
    z += Q_WEIGHTS.soldRecently
    reasons.push(`sold $${Math.round(sold).toLocaleString('en-US')} in the last hour`)
  }
  if (h.sellCount !== null && h.buyCount !== null && h.sellCount > h.buyCount && h.sellCount >= 3) {
    z += Q_WEIGHTS.netSeller
    reasons.push(`${h.sellCount} sells vs ${h.buyCount} buys`)
  }
  if (role === 'aggregate') reasons.push('aggregate of top holders (no per-wallet PnL yet)')
  return { q: sigmoid(z - Q_WEIGHTS.offset), reasons }
}

export interface BuiltQueue {
  holders: QueueHolder[]
  excluded: { address: string; label: string | null; pctSupply: number; reason: string }[]
}

/** Ranks holders by sell probability (most likely first) and drops pools/LP accounts. */
export function buildQueue(inputs: HolderInput[], ctx: QueueContext, scenario: Scenario = 'insiders'): BuiltQueue {
  const excluded: BuiltQueue['excluded'] = []
  const holders: QueueHolder[] = []
  for (const h of inputs) {
    const reason = exclusionReason(h, ctx)
    if (reason) {
      excluded.push({ address: h.address, label: h.label, pctSupply: h.pctSupply, reason })
      continue
    }
    const { q, reasons } = sellProbability(h, ctx, scenario)
    holders.push({
      rank: 0,
      address: h.address,
      label: h.label,
      role: roleOf(h, ctx),
      pctSupply: h.pctSupply,
      tokens: h.tokens,
      valueUsd: h.valueUsd,
      unrealizedPnlPct: h.unrealizedPnlPct,
      soldLastHourUsd: ctx.soldLastHourUsd.get(h.address) ?? 0,
      q,
      reasons,
    })
  }
  holders.sort((a, b) => b.q - a.q || b.valueUsd - a.valueUsd)
  holders.forEach((h, i) => (h.rank = i + 1))
  return { holders, excluded }
}

/** Tokens each ahead-seller dumps in the first wave of a scenario, most likely seller first. */
export function firstWave(inputs: HolderInput[], ctx: QueueContext, scenario: Scenario): { address: string; tokens: number; q: number }[] {
  const share = SCENARIOS[scenario].firstWaveShare
  return inputs
    .filter((h) => exclusionReason(h, ctx) === null)
    .map((h) => ({ address: h.address, tokens: h.tokens, q: sellProbability(h, ctx, scenario).q }))
    .filter((s) => s.q >= AHEAD_Q && s.tokens > 0)
    .sort((a, b) => b.q - a.q)
    .map((s) => ({ ...s, tokens: s.tokens * s.q * share }))
}
