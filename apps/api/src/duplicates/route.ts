import {
  MAX_DUPLICATES,
  distinctPeopleSchema,
  findDuplicates,
  type DistinctPeople,
  type DuplicatesResponse,
} from '@dendrogeny/domain'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AuthEnv, createAuth } from '../auth/middleware.ts'
import { TreeBusyError, TreeNotFoundError, type RecordRepository } from '../records/repository.ts'
import { inOrder, type DistinctRepository } from './repository.ts'

/** The body is `{ "people": ["<id>", "<id>"] }`. */
const MAX_BODY_BYTES = 1_000

export interface DuplicateRouteDependencies {
  records: RecordRepository
  distinct: DistinctRepository
}

/**
 * `GET /trees/:treeId/duplicates`, the tree's possible duplicates, and
 * `POST /trees/:treeId/distinct-people`, which marks two people as not the same so they aren't
 * suggested again (ADR 0014, #201). Both are for editors, who can merge. Merging itself is an
 * edit like any other, through the changes endpoint.
 */
export function duplicateRoutes(
  { records, distinct }: DuplicateRouteDependencies,
  auth: ReturnType<typeof createAuth>,
) {
  const routes = new Hono<AuthEnv>()

  routes.get('/trees/:treeId/duplicates', auth.requireRole('editor'), async (c) => {
    const treeId = c.req.param('treeId')
    // The version is read first, as for the graph: never newer than the records.
    const treeVersion = await records.getTreeVersion(treeId)
    if (treeVersion === undefined) return c.json({ error: 'not_found' }, 404)
    const [people, families, marked] = await Promise.all([
      records.list(treeId, 'person'),
      records.list(treeId, 'family'),
      distinct.list(treeId),
    ])
    const apart = new Set(marked.map((pair) => pair.join(' ')))
    const pairs = findDuplicates({ people, families }).filter(
      ({ a, b }) => !apart.has(inOrder([a, b]).join(' ')),
    )
    const response: DuplicatesResponse = {
      treeVersion,
      pairs: pairs.slice(0, MAX_DUPLICATES),
      total: pairs.length,
    }
    return c.json(response)
  })

  routes.post(
    '/trees/:treeId/distinct-people',
    auth.requireRole('editor'),
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.json({ error: 'request_too_large' }, 413),
    }),
    async (c) => {
      let body: unknown
      try {
        body = await c.req.json()
      } catch {
        return c.json(
          { error: 'invalid_request', issues: [{ path: [], code: 'invalid_json' }] },
          400,
        )
      }
      const parsed = distinctPeopleSchema.safeParse(body)
      if (!parsed.success) {
        const issues = parsed.error.issues.map((issue) => ({
          path: issue.path.filter((part) => typeof part !== 'symbol'),
          code: issue.code,
        }))
        return c.json({ error: 'invalid_request', issues }, 400)
      }

      const [a, b] = inOrder(parsed.data.people)
      try {
        const outcome = await distinct.add(c.req.param('treeId'), [a, b])
        if (outcome === 'person_missing') {
          // Someone in another tree is missing from this one too, so it can't be told apart.
          return c.json(
            {
              error: 'invalid_reference',
              issues: [{ path: ['people'], code: 'invalid_reference' }],
            },
            400,
          )
        }
      } catch (error) {
        if (error instanceof TreeBusyError) {
          return c.json({ error: `${error.job}_in_progress` }, 409)
        }
        if (error instanceof TreeNotFoundError) return c.json({ error: 'not_found' }, 404)
        throw error
      }
      const response: DistinctPeople = { people: [a, b] }
      return c.json(response)
    },
  )

  return routes
}
