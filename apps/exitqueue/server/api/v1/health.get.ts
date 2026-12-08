import { api } from '../../lib/http.ts'

export default api((_event, deps) => ({ ok: true, version: deps.version, time: new Date().toISOString() }))
