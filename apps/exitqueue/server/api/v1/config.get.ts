import { publicConfig } from '../../lib/api/meta.ts'
import { api } from '../../lib/http.ts'

export default api((_event, deps) => publicConfig(deps))
