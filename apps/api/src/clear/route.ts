import { randomUUID } from 'node:crypto'
import { clearTreeRequestSchema, recordIdSchema } from '@dendrogeny/domain'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AuthEnv, createAuth } from '../auth/middleware.ts'
import type { TreeRepository } from '../trees/repository.ts'
import type { ClearRepository } from './repository.ts'
import type { ClearStarter } from './starter.ts'
import { clearJobAsSeen } from './state.ts'

/** The request is only `{ confirm }`. */
const MAX_BODY_BYTES = 4_000

export interface ClearRouteOptions {
  trees: TreeRepository
  clears: ClearRepository
  starter: ClearStarter
  /** The current time; tests may fix it. */
  now?: () => Date
}

/**
 * Clearing a tree, for its owner, who confirms with the tree's exact name (ADR 0009).
 * `POST /trees/:treeId/clears` stores a running job, holding the tree, and starts the clear
 * function, which deletes every person, family, source and import in the background; the
 * tree and its members stay. `GET /trees/:treeId/clears/:clearId` follows the job.
 */
export function clearRoutes(
  { trees, clears, starter, now = () => new Date() }: ClearRouteOptions,
  auth: ReturnType<typeof createAuth>,
) {
  const routes = new Hono<AuthEnv>()

  routes.post(
    '/trees/:treeId/clears',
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

      const clearId = randomUUID()
      const startedAt = now()
      const outcome = await clears.start({
        treeId,
        id: clearId,
        createdBy: c.var.userId,
        startedAt,
      })
      if (outcome === 'no_tree') return c.json({ error: 'not_found' }, 404)
      if (outcome === 'import_running') return c.json({ error: 'import_in_progress' }, 409)
      if (outcome === 'clear_running') return c.json({ error: 'clear_in_progress' }, 409)

      try {
        await starter.start({ treeId, clearId })
      } catch (error) {
        // Nothing will run the job: fail it, so the tree isn't held for five minutes.
        await clears.fail(treeId, clearId, 'internal_error', now())
        throw error
      }
      console.info(JSON.stringify({ level: 'info', event: 'clear_started', treeId, clearId }))

      const job = await clears.get(treeId, clearId)
      if (!job) throw new Error('A clear job just started has gone')
      return c.json(clearJobAsSeen(job, now()), 202)
    },
  )

  routes.get('/trees/:treeId/clears/:clearId', auth.requireRole('owner'), async (c) => {
    const clearId = c.req.param('clearId')
    if (!recordIdSchema.safeParse(clearId).success) {
      return c.json(
        { error: 'invalid_request', issues: [{ path: ['clearId'], code: 'invalid_format' }] },
        400,
      )
    }
    const job = await clears.get(c.req.param('treeId'), clearId)
    return job ? c.json(clearJobAsSeen(job, now())) : c.json({ error: 'not_found' }, 404)
  })

  return routes
}
