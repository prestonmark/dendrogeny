import { personLinkSchema, type PersonLink } from '@dendrogeny/domain'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AuthEnv, createAuth } from '../auth/middleware.ts'
import { TreeBusyError, TreeNotFoundError } from '../records/repository.ts'
import type { LinkOutcome, PersonLinkRepository } from './repository.ts'

/** The body is `{ "personId": "<id>" }` or `{ "personId": null }`. */
const MAX_BODY_BYTES = 1_000

/**
 * `PUT /trees/:treeId/home-person` (owner) and `PUT /trees/:treeId/my-person` (any member):
 * where the tree's pages start, for everyone and for the caller (ADR 0010). Both answer with
 * what was stored, which `GET /api/me` then shows.
 */
export function linkRoutes(links: PersonLinkRepository, auth: ReturnType<typeof createAuth>) {
  const routes = new Hono<AuthEnv>()
  const limit = bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json({ error: 'request_too_large' }, 413),
  })

  /** Reads the body, stores the link, and answers. */
  async function setLink(
    c: Context<AuthEnv>,
    store: (link: PersonLink) => Promise<LinkOutcome>,
  ): Promise<Response> {
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'invalid_request', issues: [{ path: [], code: 'invalid_json' }] }, 400)
    }
    const parsed = personLinkSchema.safeParse(body)
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => ({
        path: issue.path.filter((part) => typeof part !== 'symbol'),
        code: issue.code,
      }))
      return c.json({ error: 'invalid_request', issues }, 400)
    }

    let outcome: LinkOutcome
    try {
      outcome = await store(parsed.data)
    } catch (error) {
      if (error instanceof TreeBusyError) return c.json({ error: `${error.job}_in_progress` }, 409)
      if (error instanceof TreeNotFoundError) return c.json({ error: 'not_found' }, 404)
      throw error
    }
    switch (outcome) {
      case 'person_missing':
        // Someone in another tree is missing from this one too, so it can't be told apart.
        return c.json(
          {
            error: 'invalid_reference',
            issues: [{ path: ['personId'], code: 'invalid_reference' }],
          },
          400,
        )
      case 'not_member':
        return c.json({ error: 'forbidden' }, 403)
      case 'set':
        return c.json(parsed.data)
    }
  }

  routes.put('/trees/:treeId/home-person', auth.requireRole('owner'), limit, (c) =>
    setLink(c, ({ personId }) =>
      links.setHomePerson(c.req.param('treeId'), personId, { userId: c.var.userId }),
    ),
  )

  routes.put('/trees/:treeId/my-person', auth.requireRole('viewer'), limit, (c) =>
    setLink(c, ({ personId }) => links.setOwnPerson(c.req.param('treeId'), c.var.userId, personId)),
  )

  return routes
}
