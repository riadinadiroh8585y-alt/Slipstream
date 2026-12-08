import { resolveAddress } from '../../../lib/api/tokens.ts'
import { api, param } from '../../../lib/http.ts'

/** Mint or pool address → token mint (GeckoTerminal and DexScreener links carry the pool). */
export default api((event, deps) => resolveAddress(deps, param(event, 'address')), { limited: true })
