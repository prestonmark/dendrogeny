import { Hono } from 'hono'

/** Routes served under /api. */
function apiRoutes() {
  return new Hono().get('/health', (c) => c.json({ status: 'ok' }))
}

/**
 * Builds the API. The same app runs in Lambda (see lambda.ts) and, later, as a local server,
 * so it must not read AWS-specific request details directly.
 */
export function createApp() {
  const app = new Hono()

  app.route('/api', apiRoutes())

  app.notFound((c) => c.json({ error: 'not_found' }, 404))

  app.onError((error, c) => {
    // Log only the error type and message: never request bodies, names or emails.
    console.error(JSON.stringify({ level: 'error', name: error.name, message: error.message }))
    return c.json({ error: 'internal_error' }, 500)
  })

  return app
}

export type App = ReturnType<typeof createApp>
