import { queue } from '../../../../lib/api/tokens.ts'
import { api, param } from '../../../../lib/http.ts'

export default api((event, deps) => queue(deps, param(event, 'mint')), { limited: true })
