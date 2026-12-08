import { notFound } from '../../lib/errors.ts'
import { api } from '../../lib/http.ts'

/** Unknown API paths answer a JSON 404, never the SPA page. */
export default api(() => {
  throw notFound()
})
