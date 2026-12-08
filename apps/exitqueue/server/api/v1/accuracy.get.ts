import { accuracyReport } from '../../lib/api/accuracy.ts'
import { api } from '../../lib/http.ts'

export default api((_event, deps) => accuracyReport(deps))
