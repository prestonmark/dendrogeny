import { toTreeGraph } from '@dendrogeny/domain'
import { Hono } from 'hono'
import type { createAuth, AuthEnv } from '../auth/middleware.ts'
import { matchesIfNoneMatch, treeEtag } from '../http/etag.ts'
import type { RecordRepository } from '../records/repository.ts'

/** `GET /trees/:treeId/graph`: the whole tree in compact form, for any member (ADR 0009). */
export function graphRoutes(records: RecordRepository, auth: ReturnType<typeof createAuth>) {
  const routes = new Hono<AuthEnv>()

  routes.get('/trees/:treeId/graph', auth.requireRole('viewer'), async (c) => {
    const treeId = c.req.param('treeId')
    // The version is read before the records: a change landing in between then gives newer
    // data under an older ETag, which the next request corrects, never the other way round.
    const treeVersion = await records.getTreeVersion(treeId)
    if (treeVersion === undefined) return c.json({ error: 'not_found' }, 404)

    const etag = treeEtag(treeVersion)
    c.header('ETag', etag)
    if (matchesIfNoneMatch(c.req.header('if-none-match'), etag)) return c.body(null, 304)

    const [people, families] = await Promise.all([
      records.list(treeId, 'person'),
      records.list(treeId, 'family'),
    ])
    return c.json(toTreeGraph(treeVersion, people, families))
  })

  return routes
}
