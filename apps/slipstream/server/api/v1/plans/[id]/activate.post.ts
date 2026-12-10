import { api, param } from '../../../../lib/http.ts'
import { activatePlan } from '../../../../lib/services/plans.ts'

export default api((event, deps) => activatePlan(deps, deps.auth.wallet(event).wallet, param(event, 'id')), { limited: true })
