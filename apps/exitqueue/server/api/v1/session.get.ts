import { api } from '../../lib/http.ts'

/** Session bootstrap: creates an anonymous session on first contact and returns its CSRF token. */
export default api(async (event, deps) => deps.auth.dto(await deps.auth.ensure(event)))
