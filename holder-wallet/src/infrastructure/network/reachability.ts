// Whether a request failed because its server could not be reached, before anything was decided.
// Kept apart from the sentences shown for errors (app/localization/i18n/describeError.ts), which
// register their translations with i18next when loaded: this module has no side effects, so the
// app's start (before i18next is set up) may load it.

/** Java's socket timeout, whatever wraps it ("fetch failed: java.net.SocketTimeoutException"). */
export const SOCKET_TIMEOUT = /sockettimeoutexception/i

/**
 * No connection. React Native's fetch on Android words a refused or unroutable connection as
 * "fetch failed: java.net.ConnectException: Failed to connect to /host:port"; axios and Node
 * word it their own ways.
 */
export const NO_CONNECTION =
  /network request failed|network error|failed to fetch|fetch failed|failed to connect|connectexception|connection refused|unknownhostexception|noroutetohostexception|econnrefused|enotfound|ehostunreach|unable to resolve host|socket hang up/i

/** A timeout of any other kind. */
export const TIMED_OUT = /timeout|timed out|etimedout|aborted/i

/** Gateways' answers that the server behind them is unavailable. */
const UNAVAILABLE_STATUSES = [502, 503, 504]

/**
 * Whether the server could not be reached at all, or answered only that it is unavailable: no
 * connection, a timeout, or a gateway's 502 / 503 / 504.
 * @param error - What a request threw (axios, fetch, or a plain Error).
 * @returns True when nothing about the request was decided by the server.
 */
export const isUnreachable = (error: unknown): boolean => {
  const failure = error as { message?: unknown; response?: { status?: unknown; data?: unknown } } | undefined
  const data = failure?.response?.data as { error_description?: unknown; detail?: unknown; message?: unknown }
  const text = [
    typeof error === 'string' ? error : failure?.message,
    typeof data === 'string' ? data : (data?.error_description ?? data?.detail ?? data?.message),
  ]
    .filter((part) => typeof part === 'string')
    .join(' ')
  if (SOCKET_TIMEOUT.test(text) || NO_CONNECTION.test(text) || TIMED_OUT.test(text)) return true
  return UNAVAILABLE_STATUSES.includes(Number(failure?.response?.status))
}
