import { api, param } from '../../../../lib/http.ts'
import { cancelPlan } from '../../../../lib/services/plans.ts'

export default api((event, deps) => cancelPlan(deps, deps.auth.wallet(event).wallet, param(event, 'id')))
