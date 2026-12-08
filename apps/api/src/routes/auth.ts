import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from '../auth/session.ts'
import type { Deps } from '../deps.ts'
import { badRequest } from '../errors.ts'

const ChallengeBody = z.object({ address: z.string().min(32).max(44) })
const LoginBody = z.object({ challenge_id: z.string().min(8).max(64), signature: z.string().min(80).max(120) })

async function body<T>(c: { req: { json: () => Promise<unknown> } }, schema: z.ZodType<T>): Promise<T> {
  const raw = await c.req.json().catch(() => null)
  const parsed = schema.safeParse(raw)
  if (!parsed.success) throw badRequest('The request body is not valid.', 'bad_body')
  return parsed.data
}

/** Session bootstrap + Sign-In With Solana (challenge → wallet signMessage → login). */
export function authRoutes(deps: Deps) {
  const app = new Hono<AppEnv>()
  const auth = deps.auth

  app.get('/session', async (c) => c.json(auth.dto(await auth.ensure(c))))

  app.post('/auth/challenge', async (c) => {
    const { address } = await body(c, ChallengeBody)
    await auth.limit(c, 'challenge', 20, 60_000)
    return c.json(await auth.challenge(address))
  })

  app.post('/auth/login', async (c) => {
    const { challenge_id, signature } = await body(c, LoginBody)
    await auth.limit(c, 'login', 20, 60_000)
    return c.json(auth.dto(await auth.login(c, challenge_id, signature)))
  })

  app.post('/auth/logout', async (c) => c.json(auth.dto(await auth.logout(c))))

  return app
}

export { body as parseBody }
