import { describe, expect, it } from 'vitest'
import { ApiError } from './api.ts'
import { createQueryClient, shouldRetry } from './query-client.ts'

describe('shouldRetry', () => {
  it.each([
    ['a network failure', new TypeError('Failed to fetch')],
    ['a server error', new ApiError(500, 'GET /api/me: 500', 'internal_error')],
    ['API Gateway timing out', new ApiError(503, 'GET /api/me: 503')],
  ])('tries again after %s, twice at most', (_, error) => {
    expect(shouldRetry(0, error)).toBe(true)
    expect(shouldRetry(1, error)).toBe(true)
    expect(shouldRetry(2, error)).toBe(false)
  })

  it.each([
    ['an ended session', new ApiError(401, 'GET /api/me: 401', 'unauthenticated')],
    ['a tree that isn’t yours', new ApiError(403, 'GET graph: 403', 'forbidden')],
    ['something missing', new ApiError(404, 'GET person: 404', 'not_found')],
    ['a response of the wrong shape', new ApiError(0, 'GET /api/me: unexpected response')],
  ])("doesn't try again after %s, which would fail the same way", (_, error) => {
    expect(shouldRetry(0, error)).toBe(false)
  })
})

describe('createQueryClient', () => {
  it('keeps data until told otherwise and checks again when the tab regains focus', () => {
    const defaults = createQueryClient().getDefaultOptions().queries
    expect(defaults?.staleTime).toBe(Infinity)
    expect(defaults?.refetchOnWindowFocus).toBe('always')
    expect(defaults?.retry).toBe(shouldRetry)
  })
})
