import { api } from '../../../lib/http.ts'
import { listPlans } from '../../../lib/services/plans.ts'

export default api(async (event, deps) => ({ items: await listPlans(deps, deps.auth.wallet(event).wallet) }))
