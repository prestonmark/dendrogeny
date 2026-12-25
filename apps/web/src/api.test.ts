import { describe, expect, it, vi } from 'vitest'
import { ApiError, createApi } from './api.ts'

describe('fetchMe', () => {
  it('sends the access token and returns the response', async () => {
    const me = { userId: 'user-1', trees: [{ treeId: 't1', name: 'Tree', role: 'viewer' }] }
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(Response.json(me)))
    expect(await createApi(fetchFn).fetchMe('token-1')).toEqual(me)
    expect(fetchFn).toHaveBeenCalledWith('/api/me', {
      headers: { Authorization: 'Bearer token-1' },
    })
  })

  it('fails with the status when the API refuses', async () => {
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json({ message: 'Unauthorized' }, { status: 401 })),
    )
    const error: unknown = await createApi(fetchFn)
      .fetchMe('token-1')
      .catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).status).toBe(401)
  })

  it('fails when the response has the wrong shape', async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(Response.json({ trees: 'none' })))
    await expect(createApi(fetchFn).fetchMe('token-1')).rejects.toThrow(/unexpected response/)
  })
})
