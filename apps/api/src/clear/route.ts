import { clearTreeRequestSchema } from '@dendrogeny/domain'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AuthEnv, createAuth } from '../auth/middleware.ts'
import {
  ImportInProgressError,
  TreeNotFoundError,
  type RecordRepository,
} from '../records/repository.ts'
import type { TreeRepository } from '../trees/repository.ts'

/** The request is only `{ confirm }`. */
const MAX_BODY_BYTES = 4_000

export interface ClearRouteOptions {
  records: RecordRepository
  trees: TreeRepository
}

/**
 * `POST /trees/:treeId/clear`: deletes every person, family, source and import in the tree,
 * for its owner, who confirms with the tree's exact name (ADR 0009). The tree and its
 * members stay. Clearing runs within the request: 10,000 records take a few seconds.
 */
export function clearRoutes(
  { records, trees }: ClearRouteOptions,
  auth: ReturnType<typeof createAuth>,
) {
  const routes = new Hono<AuthEnv>()

  routes.post(
    '/trees/:treeId/clear',
    auth.requireRole('owner'),
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.json({ error: 'request_too_large' }, 413),
    }),
    async (c) => {
      const treeId = c.req.param('treeId')
      let body: unknown
      try {
        body = await c.req.json()
      } catch {
        return c.json(
          { error: 'invalid_request', issues: [{ path: [], code: 'invalid_json' }] },
          400,
        )
      }
      const parsed = clearTreeRequestSchema.safeParse(body)
      if (!parsed.success) {
        const issues = parsed.error.issues.map((issue) => ({
          path: issue.path.filter((part) => typeof part !== 'symbol'),
          code: issue.code,
        }))
        return c.json({ error: 'invalid_request', issues }, 400)
      }

      const tree = await trees.getTree(treeId)
      if (!tree) return c.json({ error: 'not_found' }, 404)
      // Exactly the name: no trimming or folding of case, so it can't be typed by accident.
      if (parsed.data.confirm !== tree.name) {
        return c.json({ error: 'confirmation_mismatch' }, 400)
      }

      const started = Date.now()
      try {
        const result = await records.clearTree(treeId)
        console.info(
          JSON.stringify({
            level: 'info',
            event: 'tree_cleared',
            treeId,
            treeVersion: result.treeVersion,
            deleted: result.deleted,
            durationMs: Date.now() - started,
          }),
        )
        return c.json(result)
      } catch (error) {
        if (error instanceof ImportInProgressError) {
          return c.json({ error: 'import_in_progress' }, 409)
        }
        if (error instanceof TreeNotFoundError) return c.json({ error: 'not_found' }, 404)
        throw error
      }
    },
  )

  return routes
}
