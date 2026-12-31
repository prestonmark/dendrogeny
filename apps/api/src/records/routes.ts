import { recordIdSchema, type RecordType, type SourceList } from '@dendrogeny/domain'
import { Hono, type Context } from 'hono'
import type { AuthEnv, createAuth } from '../auth/middleware.ts'
import type { RecordRepository } from './repository.ts'

/** The path segment for each type of record (ADR 0009). */
const COLLECTIONS: Record<RecordType, string> = {
  person: 'people',
  family: 'families',
  source: 'sources',
  media: 'media',
}

/**
 * Reading one full record, and the list of sources, for any member of the tree (ADR 0009).
 * Edits go through the changes endpoint instead.
 */
export function recordRoutes(records: RecordRepository, auth: ReturnType<typeof createAuth>) {
  const routes = new Hono<AuthEnv>()

  for (const [type, collection] of Object.entries(COLLECTIONS) as [RecordType, string][]) {
    routes.get(`/trees/:treeId/${collection}/:id`, auth.requireRole('viewer'), async (c) => {
      const id = c.req.param('id')
      if (!recordIdSchema.safeParse(id).success) return invalidId(c)
      // A record in another tree isn't under this tree's key, so it is simply not found.
      const record = await records.get(c.req.param('treeId'), type, id)
      return record ? c.json(record) : c.json({ error: 'not_found' }, 404)
    })
  }

  routes.get('/trees/:treeId/sources', auth.requireRole('viewer'), async (c) => {
    const sources = await records.list(c.req.param('treeId'), 'source')
    const list: SourceList = {
      sources: sources
        .map(({ id, title }) => ({ id, title }))
        .sort(
          (a, b) =>
            a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }) ||
            a.id.localeCompare(b.id),
        ),
    }
    return c.json(list)
  })

  return routes
}

/** 400 naming the field, never echoing the value (ADR 0009). */
function invalidId(c: Context) {
  return c.json(
    { error: 'invalid_request', issues: [{ path: ['id'], code: 'invalid_format' }] },
    400,
  )
}
