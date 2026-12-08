import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import { z } from 'zod'
import type { AppEnv } from '../auth/session.ts'
import type { Deps } from '../deps.ts'
import { forbidden } from '../errors.ts'
import { rateLimit } from '../middleware/rateLimit.ts'
import { activatePlan, cancelPlan, createPlan, getPlan, listPlans, portfolio, prepareExit, submitSwap, tightenPlan } from '../services/plans.ts'
import { parseBody } from './auth.ts'
import { addressParam } from './params.ts'

const PlanBody = z.object({
  mint: z.string(),
  sizeUsd: z.number().min(10).max(50_000),
  maxLossPct: z.number().min(1).max(90),
  tp: z.array(z.object({ multiple: z.number().min(1.05).max(100), sellPct: z.number().min(1).max(100) })).max(4),
  mode: z.enum(['paper', 'live']),
})
const SubmitBody = z.object({ requestId: z.string().min(1).max(200), signedTransaction: z.string().min(100).max(20_000) })
const TightenBody = z.object({ stopPriceUsd: z.number().positive() })

/** Plans need a wallet session (Sign-In With Solana): paper accounts and live swaps belong to a wallet. */
export function planRoutes(deps: Deps) {
  const app = new Hono<AppEnv>()
  const auth = deps.auth
  const limited = rateLimit({ perMinute: deps.cfg.SIM_PER_MINUTE, trustProxy: deps.cfg.TRUST_PROXY })

  app.get('/plans', async (c) => c.json({ items: await listPlans(deps, auth.wallet(c).wallet) }))

  app.post('/plans', limited, async (c) => {
    const { wallet } = auth.wallet(c)
    const req = await parseBody(c, PlanBody)
    return c.json(await createPlan(deps, wallet, { ...req, mint: addressParam(req.mint, 'token address') }), 201)
  })

  app.get('/plans/:id', async (c) => {
    const { wallet } = auth.wallet(c)
    const plan = await getPlan(deps, c.req.param('id'))
    if (plan.wallet !== wallet) throw forbidden('This plan belongs to another wallet.')
    return c.json(plan)
  })

  app.post('/plans/:id/activate', limited, async (c) => c.json(await activatePlan(deps, auth.wallet(c).wallet, c.req.param('id'))))
  app.post('/plans/:id/exit', limited, async (c) => c.json(await prepareExit(deps, auth.wallet(c).wallet, c.req.param('id'))))
  app.post('/plans/:id/cancel', async (c) => c.json(await cancelPlan(deps, auth.wallet(c).wallet, c.req.param('id'))))

  app.post('/plans/:id/submit', limited, async (c) => {
    const { wallet } = auth.wallet(c)
    const { requestId, signedTransaction } = await parseBody(c, SubmitBody)
    return c.json(await submitSwap(deps, wallet, c.req.param('id'), requestId, signedTransaction))
  })

  app.post('/plans/:id/tighten', async (c) => {
    const { wallet } = auth.wallet(c)
    const { stopPriceUsd } = await parseBody(c, TightenBody)
    return c.json(await tightenPlan(deps, wallet, c.req.param('id'), stopPriceUsd))
  })

  /** Live plan events (guard alerts, fills, price ticks) as Server-Sent Events. */
  app.get('/plans/:id/events', async (c) => {
    const { wallet } = auth.wallet(c)
    const plan = await getPlan(deps, c.req.param('id'))
    if (plan.wallet !== wallet) throw forbidden('This plan belongs to another wallet.')
    return streamSSE(c, async (stream) => {
      const queue: { event: string; data: string }[] = []
      let wake: (() => void) | null = null
      const off = deps.events.subscribe(plan.id, (e) => {
        queue.push({ event: e.name, data: JSON.stringify(e.data) })
        wake?.()
      })
      stream.onAbort(() => {
        off()
        wake?.()
      })
      await stream.writeSSE({ event: 'hello', data: JSON.stringify({ planId: plan.id }) })
      while (!stream.aborted) {
        const next = queue.shift()
        if (next) {
          await stream.writeSSE(next)
          continue
        }
        await new Promise<void>((resolve) => {
          wake = resolve
          setTimeout(resolve, 25_000) // heartbeat keeps proxies from closing the stream
        })
        wake = null
        if (!queue.length && !stream.aborted) await stream.writeSSE({ event: 'ping', data: '{}' })
      }
      off()
    })
  })

  app.get('/paper/portfolio', async (c) => c.json(await portfolio(deps, auth.wallet(c).wallet)))

  return app
}
