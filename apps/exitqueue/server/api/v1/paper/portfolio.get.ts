import { api } from '../../../lib/http.ts'
import { portfolio } from '../../../lib/services/plans.ts'

export default api(async (event, deps) => portfolio(deps, deps.auth.wallet(event).wallet))
