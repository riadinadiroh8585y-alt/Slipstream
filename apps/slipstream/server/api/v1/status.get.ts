import { status } from '../../lib/api/meta.ts'
import { api } from '../../lib/http.ts'

export default api((_event, deps) => status(deps))
