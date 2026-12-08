import { chart } from '../../../../lib/api/tokens.ts'
import { api, param } from '../../../../lib/http.ts'

export default api((event, deps) => chart(deps, param(event, 'mint')), { limited: true })
