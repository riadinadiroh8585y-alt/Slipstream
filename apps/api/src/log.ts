/**
 * One JSON line per event. Callers pass controlled metadata only: never keys or raw responses.
 * Adapted from Who Got Paid (apps/api/src/log.ts).
 */
export function log(event: string, fields: Record<string, unknown> = {}): void {
  if (process.env.VITEST && !process.env.LOG_IN_TESTS) return
  console.log(`${event} ${JSON.stringify(fields)}`)
}

export function logError(event: string, error: unknown, fields: Record<string, unknown> = {}): void {
  if (process.env.VITEST && !process.env.LOG_IN_TESTS) return
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  console.error(`${event} ${JSON.stringify({ ...fields, error: detail.slice(0, 500) })}`)
}
