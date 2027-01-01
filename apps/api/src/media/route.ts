import { toMediaList } from '@dendrogeny/domain'
import { Hono } from 'hono'
import type { AuthEnv, createAuth } from '../auth/middleware.ts'
import { matchesIfNoneMatch, treeEtag } from '../http/etag.ts'
import type { RecordRepository } from '../records/repository.ts'

/** `GET /trees/:treeId/media`: every photo and document, with its links, for any member (ADR 0015). */
export function mediaRoutes(records: RecordRepository, auth: ReturnType<typeof createAuth>) {
  const routes = new Hono<AuthEnv>()

  routes.get('/trees/:treeId/media', auth.requireRole('viewer'), async (c) => {
    const treeId = c.req.param('treeId')
    // Read before the records, as for the graph: a change meanwhile then gives newer data under
    // an older ETag, which the next request corrects.
    const treeVersion = await records.getTreeVersion(treeId)
    if (treeVersion === undefined) return c.json({ error: 'not_found' }, 404)

    const etag = treeEtag(treeVersion)
    c.header('ETag', etag)
    if (matchesIfNoneMatch(c.req.header('if-none-match'), etag)) return c.body(null, 304)

    const [{ media, addedAt }, people, families, sources] = await Promise.all([
      records.listMedia(treeId),
      records.list(treeId, 'person'),
      records.list(treeId, 'family'),
      records.list(treeId, 'source'),
    ])
    return c.json(toMediaList(treeVersion, media, { people, families, sources }, addedAt))
  })

  return routes
}
