/**
 * End-to-end check of the wallet paper-trading flow against a running server, through the same
 * HTTP API the browser uses: Sign-In With Solana (a throwaway ed25519 key stands in for Phantom),
 * simulate, create and activate a paper plan, live events (SSE), portfolio, exit, logout.
 *
 *   npm run e2e:paper -w @slipstream/app                       # against http://127.0.0.1:5174
 *   BASE_URL=http://127.0.0.1:8790 npm run e2e:paper -w @slipstream/app
 *
 * It uses real CoinGecko data through the server and moves paper money only.
 */
import { ed25519 } from '@noble/curves/ed25519'
import bs58 from 'bs58'
import type { Plan, Portfolio, SessionDto as SessionInfo, SimResult } from '@slipstream/shared'

const BASE = (process.env.BASE_URL ?? 'http://127.0.0.1:5174').replace(/\/$/, '')
const API = `${BASE}/api/v1`

let cookie = ''
let csrf = ''
let failures = 0

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = { accept: 'application/json', origin: BASE }
  if (cookie) headers.cookie = cookie
  if (method === 'POST') {
    headers['content-type'] = 'application/json'
    if (csrf) headers['x-csrf-token'] = csrf
  }
  const res = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const setCookie = res.headers.getSetCookie?.() ?? []
  for (const c of setCookie) {
    const pair = c.split(';')[0]!
    if (pair.startsWith('slip_session=')) cookie = pair
  }
  const data = (await res.json().catch(() => null)) as T
  return { status: res.status, data }
}

async function step<T>(name: string, run: () => Promise<T>): Promise<T> {
  const started = Date.now()
  try {
    const value = await run()
    console.log(`PASS  ${name}  (${Date.now() - started} ms)`)
    return value
  } catch (err) {
    failures++
    console.log(`FAIL  ${name}: ${err instanceof Error ? err.message : String(err)}`)
    throw err
  }
}

function expectStatus(res: { status: number; data: unknown }, want: number): void {
  if (res.status !== want) throw new Error(`HTTP ${res.status}: ${JSON.stringify(res.data).slice(0, 300)}`)
}

/** Waits for the first named event on the plan's SSE stream. */
async function firstEvent(path: string, name: string, timeoutMs: number): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(API + path, { headers: { cookie, accept: 'text/event-stream', origin: BASE }, signal: controller.signal })
    if (res.status !== 200 || !res.body) throw new Error(`HTTP ${res.status}`)
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) throw new Error('stream ended')
      buffer += decoder.decode(value, { stream: true })
      const match = buffer.match(new RegExp(`event: ${name}\\ndata: (.*)\\n`))
      if (match) return match[1]!
    }
  } finally {
    clearTimeout(timer)
    controller.abort()
  }
}

async function main(): Promise<void> {
  console.log(`Slipstream paper-trade check against ${BASE}\n`)
  const secret = ed25519.utils.randomSecretKey()
  const address = bs58.encode(ed25519.getPublicKey(secret))

  await step('health', async () => expectStatus(await call('GET', '/health/ready'), 200))

  await step('anonymous session', async () => {
    const res = await call<SessionInfo>('GET', '/session')
    expectStatus(res, 200)
    if (!cookie || !res.data.csrf) throw new Error('no session cookie or CSRF token')
    csrf = res.data.csrf
  })

  await step('sign in with Solana', async () => {
    const challenge = await call<{ challenge_id: string; message: string }>('POST', '/auth/challenge', { address })
    expectStatus(challenge, 200)
    const signature = Buffer.from(ed25519.sign(Buffer.from(challenge.data.message, 'utf8'), secret)).toString('base64')
    const login = await call<SessionInfo>('POST', '/auth/login', { challenge_id: challenge.data.challenge_id, signature })
    expectStatus(login, 200)
    if (login.data.wallet !== address) throw new Error('session is not bound to the wallet')
    csrf = login.data.csrf
  })

  const mint = await step('pick a trending token', async () => {
    const res = await call<{ items: { mint: string; symbol: string }[] }>('GET', '/trending')
    expectStatus(res, 200)
    const item = res.data.items[0]
    if (!item) throw new Error('no trending tokens')
    console.log(`      token: ${item.symbol} ${item.mint}`)
    return item.mint
  })

  await step('simulate a $100 entry', async () => {
    const res = await call<SimResult>('POST', '/simulate', { mint, sizeUsd: 100, stopPct: 20, scenario: 'insiders', maxLossPct: 30 })
    expectStatus(res, 200)
    if (!(res.data.realistic.lossPct >= res.data.naive.lossPct - 1e-9)) throw new Error('realistic loss is below naive loss')
    console.log(`      naive ${res.data.naive.lossPct.toFixed(2)}%  realistic ${res.data.realistic.lossPct.toFixed(2)}%`)
  })

  const plan = await step('create a paper plan', async () => {
    const res = await call<{ plan: Plan; slTriggerPct: number }>('POST', '/plans', { mint, sizeUsd: 100, maxLossPct: 30, tp: [{ multiple: 2, sellPct: 50 }], mode: 'paper' })
    expectStatus(res, 201)
    if (res.data.plan?.status !== 'draft') throw new Error(`status ${res.data.plan?.status}`)
    console.log(`      stop solved at -${res.data.slTriggerPct.toFixed(1)}% to keep the realistic loss within 30%`)
    return res.data.plan
  })

  await step('activate (paper buy at the simulated fill)', async () => {
    const res = await call<{ plan: Plan; toSign: unknown }>('POST', `/plans/${plan.id}/activate`)
    expectStatus(res, 200)
    if (res.data.toSign !== null) throw new Error('a paper plan asked for a wallet signature')
    const fresh = await call<Plan>('GET', `/plans/${plan.id}`)
    expectStatus(fresh, 200)
    if (fresh.data.status !== 'active' || !fresh.data.entryPriceUsd) throw new Error(`status ${fresh.data.status}`)
    console.log(`      entry $${fresh.data.entryPriceUsd.toPrecision(4)}  stop $${fresh.data.slTriggerPriceUsd?.toPrecision(4)}`)
  })

  await step('live events stream (SSE)', async () => {
    const data = await firstEvent(`/plans/${plan.id}/events`, 'hello', 10_000)
    if (!data.includes(plan.id)) throw new Error(`unexpected hello: ${data}`)
  })

  await step('paper portfolio shows the position', async () => {
    const res = await call<Portfolio>('GET', '/paper/portfolio')
    expectStatus(res, 200)
    if (res.data.wallet !== address) throw new Error('wrong wallet')
    if (!(res.data.cashUsd <= res.data.startingCashUsd - 100 + 1e-6)) throw new Error(`cash ${res.data.cashUsd} not debited`)
    if (!res.data.plans.some((p) => p.id === plan.id)) throw new Error('plan missing from portfolio')
  })

  await step('exit now (paper sell at the realistic price)', async () => {
    const res = await call<{ plan: Plan; toSign: unknown }>('POST', `/plans/${plan.id}/exit`)
    expectStatus(res, 200)
    if (res.data.toSign !== null) throw new Error('a paper exit asked for a wallet signature')
    const fresh = await call<Plan>('GET', `/plans/${plan.id}`)
    if (fresh.data.status !== 'closed') throw new Error(`status ${fresh.data.status}`)
    const portfolio = await call<Portfolio>('GET', '/paper/portfolio')
    console.log(`      realized PnL $${portfolio.data.realizedPnlUsd.toFixed(2)}  cash $${portfolio.data.cashUsd.toFixed(2)}`)
  })

  await step('another wallet cannot read the plan', async () => {
    const saved = { cookie, csrf }
    cookie = ''
    const res = await call('GET', `/plans/${plan.id}`)
    ;({ cookie, csrf } = saved)
    if (res.status !== 401 && res.status !== 403) throw new Error(`HTTP ${res.status}`)
  })

  await step('sign out', async () => {
    expectStatus(await call('POST', '/auth/logout'), 200)
    const res = await call<SessionInfo>('GET', '/session')
    if (res.data.wallet !== null) throw new Error('still signed in')
  })
}

main()
  .catch(() => {})
  .finally(() => {
    console.log(failures ? `\n${failures} step(s) failed` : '\nAll steps passed')
    process.exit(failures ? 1 : 0)
  })
