/**
 * Jupiter Swap v2 client (https://developers.jup.ag/docs/swap). Two calls:
 *   GET  /swap/v2/order   → quote; with `taker`, also an unsigned transaction + requestId
 *   POST /swap/v2/execute → Jupiter lands the transaction the user signed in their wallet
 * The API key is optional (keyless works at a lower rate) and never leaves the server.
 * The order → sign → execute flow follows the author's earlier project meridian (tools/wallet.js);
 * here the user's wallet is the taker and signs in the browser.
 */

export const JUPITER_BASE = 'https://api.jup.ag/swap/v2'
export const SOL_MINT = 'So11111111111111111111111111111111111111112'
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
export const USDC_DECIMALS = 6
export const SOL_DECIMALS = 9

export interface JupiterOrder {
  requestId: string | null
  inAmount: string
  outAmount: string
  /** Base64 unsigned transaction; null for a quote without taker. */
  transaction: string | null
  router: string | null
  feeBps: number | null
  priceImpactPct: number | null
}

export interface JupiterExecute {
  status: 'Success' | 'Failed'
  signature: string | null
  code: number | null
  error: string | null
  totalInputAmount: string | null
  totalOutputAmount: string | null
}

export class JupiterError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'JupiterError'
  }
}

export interface JupiterOptions {
  apiKey?: string
  fetchImpl?: typeof fetch
  baseUrl?: string
  timeoutMs?: number
}

const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null)
const numOrNull = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number(v)
  return v === null || v === undefined || v === '' || !Number.isFinite(n) ? null : n
}

export class JupiterClient {
  private readonly fetchImpl: typeof fetch
  private readonly base: string
  private readonly quotes = new Map<string, { at: number; value: Promise<JupiterOrder> }>()

  constructor(private readonly opts: JupiterOptions = {}) {
    this.fetchImpl = opts.fetchImpl ?? fetch
    this.base = (opts.baseUrl ?? JUPITER_BASE).replace(/\/$/, '')
  }

  private headers(json = false): Record<string, string> {
    const h: Record<string, string> = { accept: 'application/json' }
    if (json) h['content-type'] = 'application/json'
    if (this.opts.apiKey) h['x-api-key'] = this.opts.apiKey
    return h
  }

  private async call(path: string, init: RequestInit): Promise<any> {
    const res = await this.fetchImpl(this.base + path, { ...init, signal: AbortSignal.timeout(this.opts.timeoutMs ?? 15_000) })
    const body: any = await res.json().catch(() => null)
    if (!res.ok) throw new JupiterError(res.status, String(body?.error ?? body?.errorMessage ?? `Jupiter ${res.status}`).slice(0, 200))
    return body
  }

  /** Quote (no taker) or quote + unsigned transaction (with taker). `amount` is in base units. */
  async order(p: { inputMint: string; outputMint: string; amount: string; taker?: string; slippageBps?: number }): Promise<JupiterOrder> {
    const q = new URLSearchParams({ inputMint: p.inputMint, outputMint: p.outputMint, amount: p.amount })
    if (p.taker) q.set('taker', p.taker)
    if (p.slippageBps !== undefined) q.set('slippageBps', String(p.slippageBps))
    const body = await this.call(`/order?${q}`, { headers: this.headers() })
    if (p.taker && !body?.transaction) {
      throw new JupiterError(422, String(body?.errorMessage ?? body?.error ?? 'Jupiter returned no transaction for this swap.'))
    }
    const outAmount = str(body?.outAmount)
    if (!outAmount) throw new JupiterError(422, 'Jupiter returned no quote for this pair.')
    return {
      requestId: str(body?.requestId),
      inAmount: str(body?.inAmount) ?? p.amount,
      outAmount,
      transaction: typeof body?.transaction === 'string' && body.transaction ? body.transaction : null,
      router: str(body?.router),
      feeBps: numOrNull(body?.feeBps),
      priceImpactPct: numOrNull(body?.priceImpactPct ?? body?.priceImpact),
    }
  }

  /** Cached quote (no taker) for the simulator's cross-check; 20 s TTL. */
  quote(inputMint: string, outputMint: string, amount: string): Promise<JupiterOrder> {
    const key = `${inputMint}:${outputMint}:${amount}`
    const hit = this.quotes.get(key)
    if (hit && Date.now() - hit.at < 20_000) return hit.value
    const value = this.order({ inputMint, outputMint, amount })
    value.catch(() => this.quotes.delete(key))
    this.quotes.set(key, { at: Date.now(), value })
    if (this.quotes.size > 500) this.quotes.delete(this.quotes.keys().next().value!)
    return value
  }

  async execute(signedTransaction: string, requestId: string): Promise<JupiterExecute> {
    const body = await this.call('/execute', { method: 'POST', headers: this.headers(true), body: JSON.stringify({ signedTransaction, requestId }) })
    return {
      status: body?.status === 'Success' ? 'Success' : 'Failed',
      signature: str(body?.signature),
      code: numOrNull(body?.code),
      error: str(body?.error),
      totalInputAmount: str(body?.totalInputAmount ?? body?.inputAmountResult),
      totalOutputAmount: str(body?.totalOutputAmount ?? body?.outputAmountResult),
    }
  }
}

/** USD → base units of a token with `decimals` at `priceUsd` (as an integer string). */
export function toBaseUnits(amount: number, decimals: number): string {
  if (!(amount > 0)) return '0'
  return BigInt(Math.floor(amount * 10 ** Math.min(decimals, 9))).toString() + '0'.repeat(Math.max(0, decimals - 9))
}

export const fromBaseUnits = (raw: string, decimals: number) => Number(raw) / 10 ** decimals
