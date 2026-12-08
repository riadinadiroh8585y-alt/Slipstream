import { methodology } from '../../lib/api/meta.ts'
import { CACHE_PUBLIC } from '../../lib/api/params.ts'
import { api } from '../../lib/http.ts'

export default api(() => methodology(), { cache: CACHE_PUBLIC })
