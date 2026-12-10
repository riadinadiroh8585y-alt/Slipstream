import { api, param } from '../../../../lib/http.ts'
import { prepareExit } from '../../../../lib/services/plans.ts'

export default api((event, deps) => prepareExit(deps, deps.auth.wallet(event).wallet, param(event, 'id')), { limited: true })
