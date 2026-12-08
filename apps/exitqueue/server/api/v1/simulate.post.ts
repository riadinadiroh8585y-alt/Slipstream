import { SimBody, simulateRequest } from '../../lib/api/tokens.ts'
import { api, parseBody } from '../../lib/http.ts'

/** The exit simulator: entry, sellers ahead, stop fill, loss curve, max safe size, Jupiter cross-check. */
export default api(async (event, deps) => simulateRequest(deps, await parseBody(event, SimBody)), { limited: true })
