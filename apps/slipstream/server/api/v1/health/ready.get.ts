import { setResponseStatus } from 'h3'
import { api } from '../../../lib/http.ts'

export default api(async (event, deps) => {
  const db = await deps.database.ping()
  if (!db) setResponseStatus(event, 503)
  return { ok: db, db }
})
