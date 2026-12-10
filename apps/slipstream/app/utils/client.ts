import type { ApiError } from '@slipstream/shared'

/** A failed request. `status` 0 means there was no HTTP answer at all (offline, timeout). */
export class ApiRequestError extends Error {
  readonly status: number
  readonly code: string | undefined
  readonly category: string | undefined

  constructor(message: string, status: number, code?: string, category?: string) {
    super(message)
    this.name = 'ApiRequestError'
    this.status = status
    this.code = code
    this.category = category
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** A plain value is sent as JSON; FormData is sent as multipart. */
  body?: unknown
  timeoutMs?: number
  signal?: AbortSignal
}

// useSession owns the token and registers itself here. That keeps this module free of a
// circular import and usable from unit tests.
let readCsrf: () => string = () => ''
let onUnauthorized: (() => void) | null = null

export function bindSession(csrf: () => string, unauthorized: () => void): void {
  readCsrf = csrf
  onUnauthorized = unauthorized
}

const DEFAULT_TIMEOUT_MS = 30_000


export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET'
  const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (method !== 'GET') headers['X-CSRF-Token'] = readCsrf()
  if (options.body !== undefined && !isForm) headers['Content-Type'] = 'application/json'

  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(
    () => {
      timedOut = true
      controller.abort()
    },
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  )
  const forward = (): void => controller.abort()
  options.signal?.addEventListener('abort', forward, { once: true })
  if (options.signal?.aborted) controller.abort()

  let response: Response
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      signal: controller.signal,
      body:
        options.body === undefined
          ? undefined
          : isForm
            ? (options.body as FormData)
            : JSON.stringify(options.body),
    })
  } catch (cause) {
    if (timedOut) throw new ApiRequestError('The request timed out.', 0, 'timeout')
    if (options.signal?.aborted) {
      throw new ApiRequestError('The request was cancelled.', 0, 'aborted')
    }
    throw new ApiRequestError(
      cause instanceof Error ? cause.message : 'Network error.',
      0,
      'network',
    )
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', forward)
  }

  if (response.status === 204) return undefined as T
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const body = (payload && typeof payload === 'object' ? payload : {}) as Partial<ApiError>
    // A 401 outside the login exchange means the wallet session is gone; let the session resync.
    if (response.status === 401 && !path.startsWith('/auth/')) onUnauthorized?.()
    throw new ApiRequestError(
      typeof body.error === 'string' && body.error
        ? body.error
        : `Request failed (${response.status}).`,
      response.status,
      typeof body.code === 'string' ? body.code : undefined,
      undefined,
    )
  }
  if (payload === null) {
    throw new ApiRequestError('The server sent an unreadable response.', 0, 'bad_response')
  }
  return payload as T
}

export const isApiError = (value: unknown): value is ApiRequestError =>
  value instanceof ApiRequestError
