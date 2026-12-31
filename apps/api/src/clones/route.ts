import { randomUUID } from 'node:crypto'
import { cloneTreeRequestSchema, recordIdSchema, type StartedClone } from '@dendrogeny/domain'
import { Hono } from 'hono'
import type { AccountDirectory } from '../accounts/directory.ts'
import type { AuthEnv, createAuth } from '../auth/middleware.ts'
import type { MembershipRepository } from '../members/repository.ts'
import { busyError } from '../running-job.ts'
import { newOwner, newTreeRefusal } from '../trees/new-owner.ts'
import { nameBodyLimit, readBody } from '../trees/route.ts'
import type { CloneRepository } from './repository.ts'
import type { CloneStarter } from './starter.ts'
import { cloneJobAsSeen } from './state.ts'

export interface CloneRouteOptions {
  memberships: MembershipRepository
  /** For the new owner's email, which the access token doesn't carry (ADR 0003). */
  accounts: AccountDirectory
  clones: CloneRepository
  starter: CloneStarter
  /** The current time; tests may fix it. */
  now?: () => Date
}

/**
 * Cloning a tree (#199, ADR 0014), for any member who owns a tree, as for creating one
 * (ADR 0011). `POST /trees/:treeId/clones` makes the new tree, held by a running job, and starts
 * the import function, which copies the records in the background.
 * `GET /trees/:treeId/clones/:cloneId`, under the new tree, follows the job for its owner.
 */
export function cloneRoutes(
  { memberships, accounts, clones, starter, now = () => new Date() }: CloneRouteOptions,
  auth: ReturnType<typeof createAuth>,
) {
  const routes = new Hono<AuthEnv>()

  routes.post('/trees/:treeId/clones', auth.requireRole('viewer'), nameBodyLimit, async (c) => {
    const sourceTreeId = c.req.param('treeId')
    const body = await readBody(c, cloneTreeRequestSchema)
    if ('response' in body) return body.response

    const userId = c.var.userId
    const refused = await newTreeRefusal(memberships, userId)
    if (refused) return c.json({ error: refused }, refused === 'forbidden' ? 403 : 409)

    const tree = { treeId: randomUUID(), name: body.data.name }
    const cloneId = randomUUID()
    const outcome = await clones.start({
      tree,
      owner: await newOwner(accounts, tree.treeId, userId),
      sourceTreeId,
      id: cloneId,
      startedAt: now(),
    })
    if (outcome === 'no_tree') return c.json({ error: 'not_found' }, 404)
    if (outcome !== 'started') return c.json({ error: busyError(outcome) }, 409)

    // IDs only: never either tree's name (CLAUDE.md).
    const ids = { treeId: tree.treeId, sourceTreeId, cloneId }
    console.info(JSON.stringify({ level: 'info', event: 'clone_started', ...ids }))
    try {
      await starter.start({ treeId: tree.treeId, cloneId })
    } catch (error) {
      // Nothing will run the job. The new tree is there already, so answer with it and a failed
      // job, which says what to do about it, rather than an error that leaves it unexplained.
      const errorType = error instanceof Error ? error.name : typeof error
      console.error(
        JSON.stringify({ level: 'error', event: 'clone_not_started', ...ids, errorType }),
      )
      await clones.fail(tree.treeId, cloneId, 'internal_error', now())
    }

    const job = await clones.get(tree.treeId, cloneId)
    if (!job) throw new Error('A clone job just started has gone')
    const started: StartedClone = {
      tree: { ...tree, role: 'owner' },
      clone: cloneJobAsSeen(job, now()),
    }
    return c.json(started, 202)
  })

  routes.get('/trees/:treeId/clones/:cloneId', auth.requireRole('owner'), async (c) => {
    const cloneId = c.req.param('cloneId')
    if (!recordIdSchema.safeParse(cloneId).success) {
      return c.json(
        { error: 'invalid_request', issues: [{ path: ['cloneId'], code: 'invalid_format' }] },
        400,
      )
    }
    const job = await clones.get(c.req.param('treeId'), cloneId)
    return job ? c.json(cloneJobAsSeen(job, now())) : c.json({ error: 'not_found' }, 404)
  })

  return routes
}
