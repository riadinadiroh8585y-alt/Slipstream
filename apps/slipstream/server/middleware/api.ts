import { defineEventHandler } from 'h3'
import { toApiError, useDeps, whenReady } from '../lib/http.ts'

/**
 * For every /api request: read the session cookie, then require an allowed origin, a session and
 * its CSRF token on anything that changes state (Auth.protect). Other paths serve the SPA.
 */
export default defineEventHandler(async (event) => {
  if (!event.path.startsWith('/api/')) return
  await whenReady()
  try {
    const deps = useDeps()
    await deps.auth.load(event)
    deps.auth.protect(event)
  } catch (error) {
    return toApiError(event, error)
  }
})
