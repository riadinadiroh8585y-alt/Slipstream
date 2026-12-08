import { header } from '../../../../lib/api/tokens.ts'
import { api, param } from '../../../../lib/http.ts'

export default api((event, deps) => header(deps, param(event, 'mint')), { limited: true })
