/**
 * Minimal fetch client for /api.
 *
 * - Sends the session cookie (credentials: 'include'), JSON in/out.
 * - Throws ApiError for non-2xx responses and network failures (status 0).
 * - A 401 from any protected endpoint calls the handler registered with setUnauthorizedHandler()
 *   (AuthProvider logs out and redirects to /login). Auth endpoints themselves are exempt.
 */

export type QueryValue = string | number | boolean | null | undefined
export type QueryParams = Record<string, QueryValue | readonly QueryValue[]>

export interface ValidationIssue {
  loc: (string | number)[]
  msg: string
  type?: string
}

export class ApiError extends Error {
  /** HTTP status; 0 = network error / no response. */
  readonly status: number
  /** FastAPI `detail`: a string or a list of validation issues (422). */
  readonly detail: string | ValidationIssue[] | null
  readonly path: string
  /** Parsed response body (JSON or short text), e.g. the Health object of a 503 /api/health. */
  readonly body: unknown

  constructor(
    status: number,
    path: string,
    detail: string | ValidationIssue[] | null,
    message?: string,
    body: unknown = null,
  ) {
    super(message ?? (typeof detail === 'string' ? detail : `HTTP ${status}`))
    this.name = 'ApiError'
    this.status = status
    this.path = path
    this.detail = detail
    this.body = body
  }

  /** Seconds from a 429 Retry-After header, when present. */
  retryAfterS: number | null = null

  get isNetwork(): boolean {
    return this.status === 0
  }
  get isUnauthorized(): boolean {
    return this.status === 401
  }
  get isNotFound(): boolean {
    return this.status === 404
  }
  get isValidation(): boolean {
    return this.status === 422 && Array.isArray(this.detail)
  }

  /** Field errors from a 422 body: { summary: 'обязательное поле', ... } keyed by the last loc element. */
  fieldErrors(): Record<string, string> {
    if (!Array.isArray(this.detail)) return {}
    const out: Record<string, string> = {}
    for (const issue of this.detail) {
      const field = issue.loc[issue.loc.length - 1]
      if (field !== undefined && out[String(field)] === undefined) out[String(field)] = issue.msg
    }
    return out
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError
}

/** Russian, user-facing description of any error thrown by the API layer. */
export function describeApiError(error: unknown): string {
  if (!isApiError(error)) return 'Что-то пошло не так. Попробуйте ещё раз.'
  if (error.isNetwork) return 'Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.'
  if (error.status === 401) return 'Сессия истекла, войдите снова.'
  if (error.status === 403) return 'Нет доступа.'
  if (error.status === 404) return 'Не найдено.'
  if (error.status === 409) return 'Действие сейчас невозможно.'
  if (error.status === 422) return 'Проверьте введённые данные.'
  if (error.status === 429) return 'Слишком много попыток. Подождите немного.'
  if (error.status >= 500) return 'Сервер ответил ошибкой. Попробуйте чуть позже.'
  return `Ошибка запроса (${error.status}).`
}

let unauthorizedHandler: ((error: ApiError) => void) | null = null

/** Registered once by AuthProvider. */
export function setUnauthorizedHandler(handler: ((error: ApiError) => void) | null): void {
  unauthorizedHandler = handler
}

const AUTH_PATHS = ['/api/auth/login', '/api/auth/me', '/api/auth/logout']

export function buildUrl(path: string, params?: QueryParams): string {
  if (!params) return path
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    const values = Array.isArray(value) ? value : [value]
    for (const v of values) {
      if (v === undefined || v === null || v === '') continue
      search.append(key, String(v))
    }
  }
  const qs = search.toString()
  return qs ? `${path}?${qs}` : path
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  params?: QueryParams
  body?: unknown
  signal?: AbortSignal
}

export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', params, body, signal } = options
  const url = buildUrl(path, params)
  // X-Requested-With marks the request as coming from the dashboard: the backend then answers 401 without
  // `WWW-Authenticate: Basic`, so browsers without Sec-Fetch-* headers never pop the native login dialog.
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'

  let response: Response
  try {
    response = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'include',
      signal,
    })
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === 'AbortError') throw cause
    throw new ApiError(0, path, null, 'network error')
  }

  if (response.status === 204) return undefined as T

  const contentType = response.headers.get('content-type') ?? ''
  const payload: unknown = contentType.includes('application/json')
    ? await response.json().catch(() => null)
    : await response.text().catch(() => null)

  if (!response.ok) {
    const detail =
      payload && typeof payload === 'object' && 'detail' in payload
        ? ((payload as { detail: string | ValidationIssue[] }).detail ?? null)
        : typeof payload === 'string' && payload.length < 300
          ? payload
          : null
    const error = new ApiError(response.status, path, detail, undefined, payload)
    const retryAfter = Number(response.headers.get('retry-after'))
    if (Number.isFinite(retryAfter) && retryAfter > 0) error.retryAfterS = retryAfter
    if (response.status === 401 && !AUTH_PATHS.includes(path) && unauthorizedHandler) {
      unauthorizedHandler(error)
    }
    throw error
  }
  return payload as T
}
