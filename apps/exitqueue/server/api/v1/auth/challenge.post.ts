import { z } from 'zod'
import { api, parseBody } from '../../../lib/http.ts'

const Body = z.object({ address: z.string().min(32).max(44) })

/** Sign-In With Solana, step 1: a single-use message for the wallet to sign. */
export default api(async (event, deps) => {
  const { address } = await parseBody(event, Body)
  await deps.auth.limit(event, 'challenge', 20, 60_000)
  return deps.auth.challenge(address)
})
