/**
 * Errors that cross the HTTP boundary carry a status and a stable code.
 * Adapted from Who Got Paid / Autonomous Launchpad (apps/api/src/errors.ts).
 */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = new.target.name
  }
}

export const notFound = (message = 'Not found.') => new AppError(404, 'not_found', message)
export const badRequest = (message: string, code = 'bad_request') => new AppError(400, code, message)
export const forbidden = (message: string, code = 'forbidden') => new AppError(403, code, message)
export const conflict = (message: string, code = 'conflict') => new AppError(409, code, message)
export const tooMany = () => new AppError(429, 'rate_limited', 'Too many requests. Try again in a minute.')
export const unavailable = (message: string, code = 'unavailable') => new AppError(503, code, message)
