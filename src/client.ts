const timeZone = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)

export class RequestError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message)
  }
}

export class ConnectionError extends Error {
  constructor() {
    super('Stride could not connect. Check your connection and try again.')
  }
}

export async function request<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal, accountId?: number): Promise<T> {
  const headers = new Headers()
  if (method !== 'GET') headers.set('X-Stride-Request', '1')
  if (body !== undefined) headers.set('Content-Type', 'application/json')
  if (accountId !== undefined) headers.set('X-Stride-Account', String(accountId))

  if (!navigator.onLine) throw new ConnectionError()
  const timeout = method === 'GET' || path.endsWith('/check-ins') ? AbortSignal.timeout(8_000) : undefined
  const requestSignal = signal && timeout ? AbortSignal.any([signal, timeout]) : signal ?? timeout
  let response: Response
  try {
    response = await fetch(`/api/${path}?timeZone=${timeZone}`, {
      method,
      signal: requestSignal,
      cache: 'no-store',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (reason) {
    if (signal?.aborted) throw reason
    throw new ConnectionError()
  }
  if ([502, 503, 504].includes(response.status)) throw new ConnectionError()
  if (!response.ok) {
    const error = await response.json().catch(() => null)
    throw new RequestError(error?.error || 'Could not reach the local tracker. Try again in a moment.', response.status)
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}
