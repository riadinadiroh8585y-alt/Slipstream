import { trending } from '../../lib/api/tokens.ts'
import { api } from '../../lib/http.ts'

export default api((_event, deps) => trending(deps), { limited: true })
