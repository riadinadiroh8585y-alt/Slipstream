import { api } from '../../../lib/http.ts'

export default api(async (event, deps) => deps.auth.dto(await deps.auth.logout(event)))
