import { describe, expect, it } from 'vitest'
import { createApp } from './app.ts'

describe('API app', () => {
  const app = createApp()

  it('reports health', async () => {
    const response = await app.request('/api/health')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: 'ok' })
  })

  it('returns a JSON 404 for unknown routes', async () => {
    const response = await app.request('/api/nothing-here')
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'not_found' })
  })

  it('only serves routes under /api', async () => {
    const response = await app.request('/health')
    expect(response.status).toBe(404)
  })
})
