import { z } from 'zod'
import { api, parseBody } from '../../../lib/http.ts'

const Body = z.object({ challenge_id: z.string().min(8).max(64), signature: z.string().min(80).max(120) })

/** Sign-In With Solana, step 2: verify the ed25519 signature and bind the session to the wallet. */
export default api(async (event, deps) => {
  const { challenge_id, signature } = await parseBody(event, Body)
  await deps.auth.limit(event, 'login', 20, 60_000)
  return deps.auth.dto(await deps.auth.login(event, challenge_id, signature))
})
