import { meSchema, type Me } from '@dendrogeny/domain'

/** A failed API call. status is 0 when the response wasn't what the API should send. */
export class ApiError extends Error {
  override name = 'ApiError'
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export interface Api {
  fetchMe(accessToken: string): Promise<Me>
}

export function createApi(fetchFn: typeof fetch = (...args) => fetch(...args)): Api {
  return {
    async fetchMe(accessToken) {
      const response = await fetchFn('/api/me', {
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      if (!response.ok)
        throw new ApiError(response.status, `GET /api/me: ${String(response.status)}`)
      const body: unknown = await response.json()
      const me = meSchema.safeParse(body)
      if (!me.success) throw new ApiError(0, 'GET /api/me: unexpected response')
      return me.data
    },
  }
}
