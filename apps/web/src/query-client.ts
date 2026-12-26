import { QueryClient } from '@tanstack/react-query'
import { ApiError } from './api.ts'

const MAX_RETRIES = 2

/**
 * Tries again after a network failure or a server error, which may pass, but not after a
 * refusal or a response of the wrong shape, which would fail the same way again.
 */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (failureCount >= MAX_RETRIES) return false
  if (error instanceof ApiError) return error.status >= 500
  return true
}

/**
 * Where the app keeps what the API returned, in memory only (ADR 0010). Data stays until an
 * edit marks it out of date, and is checked again whenever the tab regains focus: for the
 * graph that is a request answered 304 when nothing changed.
 */
export function createQueryClient(options: { retry?: false } = {}): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: Infinity,
        refetchOnWindowFocus: 'always',
        retry: options.retry ?? shouldRetry,
      },
    },
  })
}
